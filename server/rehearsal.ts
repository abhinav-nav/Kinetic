// A rehearsal never opens a station, accepts recordings or creates an account.
// Only the immutable, built-in examples can enter a session's in-memory database.
import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { validate, type Take } from '../src/archive.ts'
import type { AuditReport } from '../src/forensics.ts'
import type { Responses, User } from '../src/workspaceApi.ts'
import { ProjectError, Projects } from './projects.ts'
import { exampleTakes, recheck, RecheckError } from './recheck.ts'

const empty = z.strictObject({})
const byId = z.strictObject({id:z.string().uuid()})
const mutation = byId.extend({version:z.number().int().positive()})
const decision = mutation.extend({verdict:z.enum(['accepted','excluded'])})
const actions = new Set(['start','status','open','claim','release','decide','reset','logout'])
const lifetime = 15 * 60_000
const maxSessions = 12
const maxStarting = 2
const startsPerMinute = 16
const maxMutations = 180
const scenes = ['clean','detour','return'] as const
type Services = { now:()=>number, examples:typeof exampleTakes, audit:typeof recheck }
type Sample = { take:Take, report:AuditReport }
type Room = { db:DatabaseSync, projects:Projects, projectId:string }
type Session = {
  room:Room
  user:User
  expires:number
  timer:ReturnType<typeof setTimeout>
  busy:boolean
  mutations:number
}

const expired = () => new ProjectError(401,'Start a new sample review. The session is missing or expired.')
const busy = () => new ProjectError(429,'Sample reviews are busy. Wait a moment and try again.')
const unavailable = () => new ProjectError(503,'Sample review unavailable. Retry shortly.')

export class Rehearsals {
  private readonly services:Services
  private readonly sessions = new Map<string,Session>()
  private readonly attempts:number[] = []
  private starting = 0
  private samples?:Promise<Sample[]>

  constructor(options:Partial<Services>={}) {
    this.services = {now:Date.now,examples:exampleTakes,audit:recheck,...options}
  }

  // Concurrent cold starts share one worker sequence. Queue just one job at a
  // time so that station submissions can run between synthetic scenes.
  private async measure():Promise<Sample[]> {
    const takes = await this.services.examples()
    if (takes.length !== scenes.length) throw unavailable()
    const samples:Sample[] = []
    for (const [i,raw] of takes.entries()) {
      const take = validate(raw)
      if (take.origin !== 'fixture' || take.scene !== scenes[i] || take.command.source !== 'Local' ||
          take.review !== 'pending' || take.note || take.audit || take.clock || take.parent ||
          take.reviewedAt || take.calibration || take.command.speech) throw unavailable()
      const report = await this.services.audit(take)
      if (report.id !== take.id || report.source !== 'fixture' || report.version !== 'visual-audit-1' ||
          report.frames.length !== take.samples.length || JSON.stringify(report.reference) !== JSON.stringify(take.result))
        throw unavailable()
      samples.push({take,report})
    }
    return samples
  }

  private async createRoom():Promise<Room> {
    // Cache only measured fixture data. Project, reviewer, item and take IDs,
    // claims, decisions and history are private to their respective sessions.
    const measuring = this.samples ??= this.measure()
    let db:DatabaseSync|undefined
    try {
      const samples = await measuring
      const rows = samples.map(({take,report}) => {
        const id = randomUUID()
        return {take:{...take,id},report:{...report,id}}
      })
      db = new DatabaseSync(':memory:',{allowExtension:false})
      db.exec('PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF')
      const projects = new Projects(db,{
        now:this.services.now,
        examples:async()=>rows.map(r=>r.take),
        audit:async input=>{
          // Only the generated UUID differs from the measured source. Match
          // the entire pending capture before reusing its pixel measurements.
          const row = rows.find(r=>r.take.id===input.id)
          if (!row || JSON.stringify(row.take)!==JSON.stringify(input)) throw unavailable()
          return row.report
        }
      })
      const simulator:User = {role:'owner',id:randomUUID(),name:'Kinetic simulator'}
      const {project} = await projects.handle('create',{name:'Simulation review'},()=>simulator) as Responses['create']
      await projects.handle('seed',{projectId:project.id},()=>simulator)
      return {db,projects,projectId:project.id}
    } catch (err) {
      db?.close()
      if (this.samples === measuring) this.samples = undefined
      if (err instanceof RecheckError && err.code === 'BUSY') throw busy()
      throw unavailable()
    }
  }

  private async snapshot(room:Room, user:User, expires:number) {
    const {projects,projectId} = room
    const {items,events} = await projects.handle('list',{projectId},()=>user) as Responses['list']
    const {projects:[project]} = await projects.handle('projects',{},()=>user) as Responses['projects']
    if (project?.id!==projectId || items.length!==3 || items.some(i=>!i.simulated || i.origin!=='fixture'))
      throw unavailable()
    return {user:{...user},project,items,events,expires:new Date(expires).toISOString()}
  }

  private destroy(token:string) {
    const session = this.sessions.get(token)
    if (!session) return
    this.sessions.delete(token)
    clearTimeout(session.timer)
    session.room.db.close()
  }

  private sweep(now:number) {
    for (const [token,session] of this.sessions) if (now>=session.expires) this.destroy(token)
  }

  private async start() {
    const now = this.services.now()
    this.sweep(now)
    while (this.attempts.length && this.attempts[0]<=now-60_000) this.attempts.shift()
    if (this.attempts.length>=startsPerMinute) throw busy()
    this.attempts.push(now)
    if (this.sessions.size+this.starting>=maxSessions || this.starting>=maxStarting) throw busy()
    this.starting++
    let room:Room|undefined
    try {
      const expires = now+lifetime
      const user:User = {id:randomUUID(),role:'reviewer',name:'Sample reviewer'}
      room = await this.createRoom()
      const snapshot = await this.snapshot(room,user,expires)
      const remaining = expires-this.services.now()
      if (remaining<=0) throw expired()
      const token = 'kd1_'+randomBytes(32).toString('base64url')
      const timer = setTimeout(()=>this.destroy(token),Math.min(remaining,lifetime)).unref()
      this.sessions.set(token,{room,user,expires,timer,busy:false,mutations:0})
      room = undefined // Ownership transferred to the expiry timer and logout.
      return {token,...snapshot}
    } finally {
      room?.db.close()
      this.starting--
    }
  }

  private require(token:string) {
    const session = this.sessions.get(token)
    if (!session || this.services.now()>=session.expires) {
      this.destroy(token)
      throw expired()
    }
    return session
  }

  private async review(action:string, body:unknown, token:string) {
    if (!actions.has(action)) throw new ProjectError(404,'Unknown sample review action.')
    if (action==='start') {
      if (token!=='') throw new ProjectError(401,'Start a sample review without a session token.')
      empty.parse(body)
      return this.start()
    }
    const session = this.require(token)
    if (session.busy) throw new ProjectError(409,'A sample request is in progress. Refresh and retry.')
    session.busy = true
    const {room,user,expires} = session
    const auth = () => user
    try {
      if (action==='logout') {
        empty.parse(body)
        this.destroy(token)
        return {ok:true}
      }
      if (action==='open') {
        const opened = await room.projects.handle('open',byId.parse(body),auth) as Responses['open']
        this.require(token)
        return opened
      }
      if (action==='status') empty.parse(body)
      else {
        // Bound event history and reset work even if a client repeatedly
        // claims/releases the same item within a valid session.
        if (++session.mutations>maxMutations)
          throw new ProjectError(429,'Sample action limit reached. End this sample and start a new one.')
        if (action==='reset') {
          empty.parse(body)
          const next = await this.createRoom()
          try {
            const snapshot = await this.snapshot(next,user,expires)
            this.require(token)
            session.room = next
            room.db.close()
            return snapshot
          } finally {
            if (session.room!==next) next.db.close()
          }
        }
        if (action==='decide') {
          const input = decision.parse(body)
          const note = input.verdict==='accepted'
            ? 'Approved for simulation rehearsal only.'
            : 'Excluded during simulation rehearsal.'
          await room.projects.handle('decide',{...input,note},auth)
        } else if (action==='claim' || action==='release') {
          await room.projects.handle(action,mutation.parse(body),auth)
        }
      }
      const snapshot = await this.snapshot(room,user,expires)
      this.require(token)
      return snapshot
    } finally { session.busy = false }
  }

  async handle(action:string,body:unknown,token:string):Promise<unknown> {
    try { return await this.review(action,body,token) }
    catch (err) {
      if (err instanceof ProjectError) throw err
      if (err instanceof z.ZodError) throw new ProjectError(400,'Check the sample review request and try again.')
      throw unavailable()
    }
  }
}
