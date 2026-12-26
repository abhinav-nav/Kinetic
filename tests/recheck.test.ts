import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { makeTake, pack, unpack, type Take } from '../src/archive.ts'
import { draw, type Scene } from '../src/scene.ts'
import { tracker } from '../src/engine.ts'
import { exampleTakes, recheck, RecheckError } from '../server/recheck.ts'

const task = { object:'red', bin:'blue' } as const
const command = { source:'Local' as const, text:'Move red to blue', task }
const rejected = (code: RecheckError['code']) => (e: unknown) =>
  e instanceof RecheckError && e.code === code

function rendered(scene: Scene, width = 640, height = 360, count = 61) {
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  const detect = tracker(width, height)
  const frames: string[] = [], samples = []
  for (let i=0; i<count; i++) {
    draw(ctx as unknown as CanvasRenderingContext2D, scene, i*100, task)
    // Force a small changing sensor patch to avoid classifying the test as frozen.
    ctx.fillStyle = 'rgb('+i*4+',50,80)'
    ctx.fillRect(0,0,16,16)
    samples.push(detect(ctx.getImageData(0,0,width,height),i*100))
    frames.push(canvas.toDataURL('image/jpeg',.70))
  }
  return makeTake({command, origin:'test', frames, samples})
}

test('server examples are fresh local fixtures and all three remeasure independently', async () => {
  const [first, second] = await Promise.all([exampleTakes(), exampleTakes()])
  assert.deepEqual(first.map(t=>t.scene),['clean','detour','return'])
  assert.equal(new Set([...first,...second].map(t=>t.id)).size, 6)
  for (const [i,t] of first.entries()) {
    assert.equal(t.review, 'pending')
    assert.equal(t.origin, 'fixture')
    assert.equal(t.command.source, 'Local')
    assert.equal(t.frames, undefined)
    assert.deepEqual(t.samples, second[i].samples)
    assert.deepEqual(await unpack(await pack(t)), t)
  }
  const [clean, detour, returned] = await Promise.all(first.map(recheck))
  assert.equal(clean.level, 'consistent')
  assert.equal(clean.replay.status, 'ready')
  assert.equal(detour.level, 'consistent')
  assert.equal(detour.replay.status, 'block')
  assert.equal(returned.level, 'discrepancy')
  assert.equal(returned.replay.status, 'ready')
  assert.equal(returned.continuity?.decoded?.severity, 'discrepancy')
  assert.equal(clean.frames.length, first[0].samples.length)
  assert.equal(clean.stable, 4)
})

test('decoded JPEGs expose a swapped trace even with a reassuring client summary', async () => {
  const clean = rendered('clean')
  const detour = rendered('detour')
  const spoof: Take = {...clean, frames:detour.frames, audit:{
    version:'visual-audit-1', level:'consistent', conflicts:0, total:4, stable:4, drift95:0
  }}
  const genuine = recheck(clean)
  const altered = recheck(spoof)
  // Mutating a queued input must not replace its bytes or task.
  spoof.frames = clean.frames
  const [a,b] = await Promise.all([genuine, altered])
  assert.equal(a.level, 'consistent')
  assert.equal(a.replay.status, 'ready')
  assert.equal(a.conflicts, 0)
  assert.equal(b.level, 'discrepancy')
  assert.equal(b.replay.status, 'block')
  assert.ok(b.conflicts > 0)
  assert.equal(b.reference.status, 'ready')
})

test('rejects arbitrary sources, malformed JPEGs, oversized payloads and extra fields', async () => {
  const t = rendered('clean',640,360,1)
  const withFrame = (value:string) => ({...t, frames:[value]})
  for (const bad of ['https://invalid.example/a.jpg','file:///missing','/missing','data:image/svg+xml;base64,AAAA']) {
    await assert.rejects(recheck(withFrame(bad)), rejected('INVALID'))
  }
  const prefix = 'data:image/jpeg;base64,'
  await assert.rejects(recheck(withFrame(prefix+'A'.repeat(400000))),rejected('LIMIT'))
  const jpeg = t.frames![0]
  const bytes = Buffer.from(jpeg.slice(prefix.length), 'base64')
  const multi = prefix + Buffer.concat([bytes,bytes]).toString('base64')
  const noncanonical:Take = {...t,command:{...t.command, extra:true} as Take['command']}
  for (const bad of [
    rendered('clean',320,180,1), withFrame(jpeg.slice(0,-4)), withFrame(multi),
    withFrame(jpeg+'='), noncanonical, {...t,result:{...t.result,at:100}}
  ]) await assert.rejects(recheck(bad), rejected('INVALID'))
})

test('queue saturation never spawns unbounded decoders and timed-out jobs release their slots', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  try {
    const jobs = Array.from({length:5}, () => assert.rejects(exampleTakes(), rejected('TIMEOUT')))
    await assert.rejects(exampleTakes(), rejected('BUSY'))
    // Advance both the active decoder deadline and all waiting deadlines.
    t.mock.timers.tick(40001)
    await Promise.all(jobs)
  } finally {
    t.mock.timers.reset()
  }
  assert.equal((await exampleTakes()).length, 3)
})
