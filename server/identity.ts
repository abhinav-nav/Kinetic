import {createHash,randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import {z} from 'zod'

export type User={id:string,name:string,role:'owner'|'operator'|'reviewer'}
type Role=User['role']
type MemberRole=Exclude<Role,'owner'>
type SignIn={token:string,user:User}

export class IdentityError extends Error {
  readonly status:number
  constructor(status:number,message:string){
    super(message)
    this.name='IdentityError'
    this.status=status
  }
}

const minute=60_000
const sessionLifetime=12*60*minute
const inviteLifetime=15*minute
const sessionPattern=/^ks1_[A-Za-z0-9_-]{43}$/
const invitationPattern=/^ki1_[A-Za-z0-9_-]{32}$/
const digest=(text:string)=>createHash('sha256').update(text).digest('hex')
const keyOf=(name:string)=>name.toLowerCase().normalize('NFKC')
const invalidLogin=()=>new IdentityError(401,'Name or password is incorrect.')
const invalidInvitation=()=>new IdentityError(400,'Invitation is invalid or expired.')
const unavailable=()=>new IdentityError(503,'Station sign-in is unavailable. Please retry.')
const slowDown=()=>new IdentityError(429,'Too many attempts. Please wait before retrying.')

const validName=z.string().max(256)
  .transform(s=>s.normalize('NFKC').trim().replace(/ +/g,' '))
  .refine(s=>Array.from(s).length>=2&&Array.from(s).length<=48&&
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._-]*$/u.test(s))
const validPassword=z.string().max(256).refine(s=>{
  const n=Array.from(s).length
  return n>=12&&n<=128&&s.trim().length>0&&!/[\u0000\p{Cs}]/u.test(s)
})
const credentials=z.strictObject({name:validName,password:validPassword})
const enrollment=credentials.extend({code:z.string().max(128).trim().regex(invitationPattern)})
const invitation=z.strictObject({role:z.enum(['operator','reviewer'])})
const revocation=z.strictObject({id:z.string().uuid()})
const empty=z.strictObject({})

function credentialError(error:z.ZodError):never{
  if(error.issues.some(issue=>issue.path[0]==='name')){
    throw new IdentityError(400,'Use a name of 2–48 characters, starting with a letter or number. Spaces, dots, dashes and underscores are allowed.')
  }
  if(error.issues.some(issue=>issue.path[0]==='password')){
    throw new IdentityError(400,'Use a password of 12–128 characters.')
  }
  throw new IdentityError(400,'Expected a name and password.')
}

function readCredentials(body:unknown,login:boolean){
  const parsed=credentials.safeParse(body)
  if(parsed.success)return parsed.data
  if(login)throw invalidLogin()
  return credentialError(parsed.error)
}

// Version the work factor alongside each verifier. Scrypt runs off the JS thread.
// Limit simultaneous KDF jobs across connections to keep station memory bounded.
let inFlight=0
async function derive(password:string,salt:Uint8Array):Promise<Buffer>{
  if(inFlight>=2)throw slowDown()
  inFlight++
  try{
    return await new Promise<Buffer>((resolve,reject)=>{
      scrypt(password,salt,32,{N:65536,r:8,p:2,maxmem:128*1024*1024},
        (err,key)=>err?reject(unavailable()):resolve(key))
    })
  }finally{inFlight--}
}

function publicUser(row:User):User{
  return {id:row.id,name:row.name,role:row.role}
}

export class Identity {
  private readonly db:DatabaseSync
  private readonly now:()=>number
  private readonly dummySalt=randomBytes(16)
  private readonly dummyDigest=randomBytes(32)

  constructor(db:DatabaseSync,now:()=>number=Date.now){
    this.db=db
    this.now=now
    db.exec(`
      CREATE TABLE IF NOT EXISTS identity_users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        login_name TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('owner','operator','reviewer')),
        verifier_version INTEGER NOT NULL CHECK (verifier_version=1),
        salt BLOB NOT NULL CHECK(length(salt)=16),
        verifier BLOB NOT NULL CHECK(length(verifier)=32),
        joined_at INTEGER NOT NULL,
        revoked_at INTEGER,
        CHECK (role!='owner' OR revoked_at IS NULL)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS identity_one_owner ON identity_users(role) WHERE role='owner';
      CREATE TABLE IF NOT EXISTS identity_sessions (
        digest TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES identity_users(id),
        issued_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS identity_session_user ON identity_sessions(user_id);
      CREATE TABLE IF NOT EXISTS identity_invites (
        digest TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('operator','reviewer')),
        created_by TEXT NOT NULL REFERENCES identity_users(id),
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS identity_limits (
        bucket TEXT PRIMARY KEY,
        attempts INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      ) STRICT;
    `)
  }

  initialized():boolean{
    try{return !!this.db.prepare("SELECT 1 FROM identity_users WHERE role='owner'").get()}
    catch{throw unavailable()}
  }

  user(token:string):User|null{
    if(typeof token!=='string'||!sessionPattern.test(token))return null
    try{
      const row=this.db.prepare(`
        SELECT u.id,u.name,u.role FROM identity_sessions s
        JOIN identity_users u ON u.id=s.user_id
        WHERE s.digest=? AND s.expires_at>? AND u.revoked_at IS NULL
      `).get(digest(token),this.now()) as User|undefined
      return row?publicUser(row):null
    }catch{throw unavailable()}
  }

  require(token:string,...roles:Role[]):User{
    const user=this.user(token)
    if(!user)throw new IdentityError(401,'Sign in to continue.')
    if(roles.length&&!roles.includes(user.role))throw new IdentityError(403,'Your role cannot perform this action.')
    return user
  }

  // No await inside any transaction. Recheck invariants after each password derivation.
  private write<T>(operation:()=>T):T{
    this.db.exec('BEGIN IMMEDIATE')
    try{
      const value=operation()
      this.db.exec('COMMIT')
      return value
    }catch(error){
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private limit(bucket:string,max:number,windowMs=minute){
    const now=this.now()
    this.db.prepare('DELETE FROM identity_limits WHERE expires_at<=?').run(now)
    const update=this.db.prepare(`
      INSERT INTO identity_limits(bucket,attempts,expires_at) VALUES (?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 WHERE attempts<?
    `).run(bucket,now+windowMs,max)
    if(!update.changes)throw slowDown()
  }

  private session(user:User):SignIn{
    const token='ks1_'+randomBytes(32).toString('base64url'),now=this.now()
    this.db.prepare('DELETE FROM identity_sessions WHERE expires_at<=?').run(now)
    this.db.prepare(`
      DELETE FROM identity_sessions WHERE rowid IN (
        SELECT rowid FROM identity_sessions WHERE user_id=? ORDER BY issued_at DESC,rowid DESC LIMIT -1 OFFSET 7
      )
    `).run(user.id)
    this.db.prepare('INSERT INTO identity_sessions(digest,user_id,issued_at,expires_at) VALUES (?,?,?,?)')
      .run(digest(token),user.id,now,now+sessionLifetime)
    return {token,user:publicUser(user)}
  }

  private create(name:string,role:Role,salt:Buffer,key:Buffer):SignIn{
    const loginName=keyOf(name)
    if(this.db.prepare('SELECT 1 FROM identity_users WHERE login_name=?').get(loginName)){
      throw new IdentityError(409,'That name is unavailable.')
    }
    const id=randomUUID()
    this.db.prepare(`INSERT INTO identity_users
      (id,name,login_name,role,verifier_version,salt,verifier,joined_at) VALUES (?,?,?,?,1,?,?,?)`)
      .run(id,name,loginName,role,salt,key,this.now())
    return this.session({id,name,role})
  }

  private async setup(body:unknown){
    const conflict=()=>new IdentityError(409,'This station already has an owner.')
    if(this.initialized())throw conflict()
    this.limit('setup',6)
    const {name,password}=readCredentials(body,false)
    const salt=randomBytes(16),key=await derive(password,salt)
    try{
      return this.write(()=>{
        if(this.initialized())throw conflict()
        return this.create(name,'owner',salt,key)
      })
    }finally{key.fill(0)}
  }

  private async login(body:unknown){
    this.limit('login',40)
    const {name,password}=readCredentials(body,true)
    const loginName=keyOf(name),bucket='account/'+digest(loginName)
    this.limit(bucket,6)
    const row=this.db.prepare(`
      SELECT id,name,role,salt,verifier FROM identity_users
      WHERE login_name=? AND revoked_at IS NULL AND verifier_version=1
    `).get(loginName) as (User&{salt:Uint8Array,verifier:Uint8Array})|undefined
    // Unknown and revoked accounts still incur the same password work.
    const key=await derive(password,row?.salt??this.dummySalt)
    const valid=timingSafeEqual(key,row?.verifier??this.dummyDigest)
    key.fill(0)
    if(!valid||!row)throw invalidLogin()
    return this.write(()=>{
      if(!this.db.prepare('SELECT 1 FROM identity_users WHERE id=? AND revoked_at IS NULL').get(row.id))throw invalidLogin()
      this.db.prepare('DELETE FROM identity_limits WHERE bucket=?').run(bucket)
      return this.session(row)
    })
  }

  private invite(body:unknown,token:string){
    const owner=this.require(token,'owner')
    const parsed=invitation.safeParse(body)
    if(!parsed.success)throw new IdentityError(400,'Choose an operator or reviewer.')
    this.limit('invite',12,inviteLifetime)
    const code='ki1_'+randomBytes(24).toString('base64url'),now=this.now()
    const deadline=now+inviteLifetime
    this.db.prepare('DELETE FROM identity_invites WHERE expires_at<=?').run(now)
    this.db.prepare('INSERT INTO identity_invites(digest,role,created_by,expires_at) VALUES (?,?,?,?)')
      .run(digest(code),parsed.data.role,owner.id,deadline)
    return {code,expires:new Date(deadline).toISOString()}
  }

  private async join(body:unknown){
    this.limit('join',24)
    const parsed=enrollment.safeParse(body)
    if(!parsed.success){
      if(parsed.error.issues.some(i=>i.path[0]==='code'))throw invalidInvitation()
      if(parsed.error.issues.some(i=>i.code==='unrecognized_keys'))throw new IdentityError(400,'Supply only name, password and invitation code.')
      credentialError(parsed.error)
    }
    const {code,name,password}=parsed.data
    const id=digest(code)
    if(!this.db.prepare('SELECT 1 FROM identity_invites WHERE digest=? AND expires_at>?').get(id,this.now())){
      throw invalidInvitation()
    }
    const salt=randomBytes(16),key=await derive(password,salt)
    try{
      return this.write(()=>{
        const invite=this.db.prepare('DELETE FROM identity_invites WHERE digest=? AND expires_at>? RETURNING role')
          .get(id,this.now()) as {role:MemberRole}|undefined
        if(!invite)throw invalidInvitation()
        return this.create(name,invite.role,salt,key)
      })
    }finally{key.fill(0)}
  }

  private members(body:unknown,token:string){
    this.require(token,'owner')
    if(!empty.safeParse(body??{}).success)throw new IdentityError(400,'Unexpected input.')
    const rows=this.db.prepare(`
      SELECT id,name,role,revoked_at FROM identity_users
      ORDER BY role='owner' DESC,login_name
    `).all() as (User&{revoked_at:number|null})[]
    return {members:rows.map(row=>({...publicUser(row),revoked:row.revoked_at!==null}))}
  }

  private revoke(body:unknown,token:string){
    this.require(token,'owner')
    const parsed=revocation.safeParse(body)
    if(!parsed.success)throw new IdentityError(400,'Select a valid member.')
    const {id}=parsed.data
    return this.write(()=>{
      const target=this.db.prepare('SELECT role FROM identity_users WHERE id=?').get(id)
      if(!target)throw new IdentityError(404,'Member not found.')
      if(target.role==='owner')throw new IdentityError(403,'The station owner cannot be revoked.')
      this.db.prepare('UPDATE identity_users SET revoked_at=? WHERE id=? AND revoked_at IS NULL').run(this.now(),id)
      this.db.prepare('DELETE FROM identity_sessions WHERE user_id=?').run(id)
      return {ok:true}
    })
  }

  async handle(action:string,body:unknown,token:string):Promise<unknown>{
    try{
      switch(action){
        case 'setup':return await this.setup(body)
        case 'login':return await this.login(body)
        case 'invite':return this.invite(body,token)
        case 'join':return await this.join(body)
        case 'members':return this.members(body,token)
        case 'revoke':return this.revoke(body,token)
        case 'logout':
          if(!empty.safeParse(body??{}).success)throw new IdentityError(400,'Unexpected input.')
          if(typeof token==='string'&&sessionPattern.test(token)){
            this.db.prepare('DELETE FROM identity_sessions WHERE digest=?').run(digest(token))
          }
          return {ok:true}
        default:throw new IdentityError(404,'Unknown identity action.')
      }
    }catch(error){
      if(error instanceof IdentityError)throw error
      throw unavailable()
    }
  }
}
