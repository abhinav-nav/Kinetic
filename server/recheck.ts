// Isolate native JPEG work from workspace requests. No server environment,
// credentials, executable names or file paths are supplied by the caller.
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Take } from '../src/archive.ts'
import type { AuditReport } from '../src/forensics.ts'

export type PixelRequest = { kind: 'check'; take: Take } | { kind: 'examples' }
export type PixelResponse = { kind: 'report'; report: AuditReport } |
  { kind: 'examples'; takes: Take[] } | { kind: 'error'; code: 'LIMIT' | 'INVALID' }

const MiB = 1024 * 1024
const maxEvidence = 32 * MiB
const maxInFlight = 64 * MiB
const maxJobs = 5
const activeTimeout = 25_000
const totalTimeout = 40_000
const workerFile = new URL('./pixelWorker.ts', import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))

const messages = {
  INVALID: 'Noncanonical or unreadable evidence. Export a fresh take.',
  BUSY: 'Pixel audit queue is full. Retry in a moment.',
  TIMEOUT: 'Pixel audit exceeded the time limit. Retry with a shorter take.',
  LIMIT: 'Pixel audit exceeds the station size limit.',
  FAILED: 'Pixel audit worker unavailable. The take remains unverified.'
} as const

export class RecheckError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code])
    this.name = 'RecheckError'
  }
}

type Job = {
  request: PixelRequest
  bytes: number
  expires: number
  resolve: (response: PixelResponse) => void
  reject: (reason: Error) => void
  timer?: ReturnType<typeof setTimeout>
}
const queue: Job[] = []
let active = false
let inFlight = 0

function launch(request: PixelRequest, timeout: number): Promise<PixelResponse> {
  return new Promise((resolve, reject) => {
    const child = fork(workerFile, [], {
      cwd: root,
      execArgv: ['--import', 'tsx', '--max-old-space-size=160', '--max-semi-space-size=8'],
      env: { PATH: process.env.PATH, DISABLE_SYSTEM_FONTS_LOAD: '1' },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'advanced'
    })
    let reply: PixelResponse | undefined
    let problem: RecheckError | undefined
    const stop = (reason: RecheckError) => {
      problem ??= reason
      if (child.pid && child.exitCode === null && !child.killed) child.kill('SIGKILL')
    }
    const timer = setTimeout(() => stop(new RecheckError('TIMEOUT')), timeout)
    child.once('message', (response: PixelResponse) => { reply = response })
    child.once('error', () => stop(new RecheckError('FAILED')))
    // Wait for process teardown before returning its slot to the queue. A
    // decoder crash or partial IPC reply never yields an approval signal.
    child.once('close', code => {
      clearTimeout(timer)
      if (problem) return reject(problem)
      if (code !== 0 || !reply) return reject(new RecheckError('FAILED'))
      if (reply.kind === 'error') return reject(new RecheckError(reply.code))
      resolve(reply)
    })
    try {
      child.send(request, error => { if (error) stop(new RecheckError('FAILED')) })
    } catch {
      stop(new RecheckError('FAILED'))
    }
  })
}

async function drain() {
  if (active) return
  active = true
  while (queue.length) {
    const job = queue.shift()!
    clearTimeout(job.timer)
    const remaining = job.expires - performance.now()
    try {
      if (remaining <= 0) throw new RecheckError('TIMEOUT')
      job.resolve(await launch(job.request, Math.min(activeTimeout, remaining)))
    } catch (err) {
      job.reject(err instanceof RecheckError ? err : new RecheckError('FAILED'))
    } finally {
      inFlight -= job.bytes
    }
  }
  active = false
}

function submit(request: PixelRequest) {
  if (queue.length + Number(active) >= maxJobs) throw new RecheckError('BUSY')
  let bytes = 0
  if (request.kind === 'check') {
    if (!request.take || typeof request.take !== 'object') throw new RecheckError('INVALID')
    const { frames, samples, ...metadata } = request.take
    if (!Array.isArray(samples) || !samples.length || samples.length > 320 ||
        (frames !== undefined && (!Array.isArray(frames) || frames.length !== samples.length)))
      throw new RecheckError('INVALID')
    // The server accepts bounded JSON. Copy the small metadata now and freeze
    // the frame list by value, keeping immutable JPEG strings shared in the queue.
    bytes = Buffer.byteLength(JSON.stringify({ ...metadata, samples, ...(frames ? { frames: [] } : {}) }))
    if (bytes > MiB) throw new RecheckError('LIMIT')
    for (const frame of frames ?? []) {
      if (typeof frame !== 'string' || !frame.startsWith('data:image/jpeg;base64,'))
        throw new RecheckError('INVALID')
      if (frame.length > 400000 || (bytes += Buffer.byteLength(frame) + 3) > maxEvidence)
        throw new RecheckError('LIMIT')
    }
    if (inFlight + bytes > maxInFlight) throw new RecheckError('BUSY')
    request = { kind: 'check', take: { ...structuredClone({ ...metadata, samples }),
      ...(frames ? { frames: frames.slice() } : {}) } }
  }
  return new Promise<PixelResponse>((resolve, reject) => {
    const job: Job = { request, bytes, expires: performance.now()+totalTimeout, resolve, reject }
    job.timer = setTimeout(() => {
      const i = queue.indexOf(job)
      if (i >= 0) {
        queue.splice(i, 1)
        inFlight -= bytes
        reject(new RecheckError('TIMEOUT'))
      }
    }, totalTimeout)
    inFlight += bytes
    queue.push(job)
    void drain()
  })
}

export async function recheck(take: Take): Promise<AuditReport> {
  const result = await submit({ kind: 'check', take })
  if (result.kind !== 'report') throw new RecheckError('FAILED')
  return result.report
}

export async function exampleTakes(): Promise<Take[]> {
  const result = await submit({ kind: 'examples' })
  if (result.kind !== 'examples') throw new RecheckError('FAILED')
  return result.takes
}
