// One job per process. Native decoder state and decoded pixels die with the job.
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { isDeepStrictEqual } from 'node:util'
import { makeTake, validate, type Take } from '../src/archive.ts'
import { localCommand } from '../src/domain.ts'
import { auditPixels, jpegSize } from '../src/forensics.ts'
import { draw, simulate } from '../src/scene.ts'
import type { PixelRequest, PixelResponse } from './recheck.ts'

const jpegPrefix = 'data:image/jpeg;base64,'
const maxResident = 448 * 1024 * 1024
class Limit extends Error {}

function memoryCheck() {
  if (process.memoryUsage.rss() > maxResident) throw new Limit()
}

// Canvas exports contain one ordinary JPEG. Reject textual paths, permissive
// base64 decodes, multiple images, ambiguous dimensions and truncated scans
// before passing data to the native image reader. Never pass a string to it.
function jpegBytes(url: string): Buffer {
  jpegSize(url)
  const data = url.slice(jpegPrefix.length)
  const bytes = Buffer.from(data, 'base64')
  if (bytes.toString('base64') !== data || bytes.readUInt16BE(0) !== 0xffd8)
    throw Error('Invalid encoding')
  let pos = 2
  let dimensions = false
  let scans = 0
  let segments = 0
  // JPEG segment lengths count the length field but exclude the marker.
  while (pos < bytes.length && ++segments <= 512) {
    if (bytes[pos++] !== 0xff) break
    while (bytes[pos] === 0xff) ++pos
    const marker = bytes[pos++]
    if (marker === 0xd9 && scans && pos === bytes.length) return bytes
    const size = bytes.readUInt16BE(pos)
    if (size < 2 || pos + size > bytes.length) break
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (dimensions || size !== 17 || bytes[pos + 2] !== 8 || bytes[pos + 7] !== 3) break
      dimensions = true
    } else if (marker === 0xda) {
      if (!dimensions || size < 8 || ++scans > 32) break
      pos += size
      // Skip entropy-coded data, accounting for byte stuffing and restart markers.
      while (pos < bytes.length) {
        if (bytes[pos] !== 0xff) { pos++; continue }
        const next = bytes[pos + 1]
        if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break
        pos += 2
      }
      continue
    } else if (!(marker === 0xc4 || marker === 0xdb || marker === 0xdd ||
                 (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe)) break
    pos += size
  }
  throw Error('Incomplete or unsupported JPEG')
}

async function inspect(input: Take) {
  const take = validate(input)
  if (!isDeepStrictEqual(input, take)) throw Error('Unexpected take fields')
  const { scene, samples, command } = take
  const [width, height] = take.origin === 'fixture' ? [320, 180] : [640, 360]
  const ctx = createCanvas(width, height).getContext('2d')
  const report = await auditPixels(take, async i => {
    memoryCheck()
    if (take.origin === 'fixture') {
      draw(ctx as unknown as CanvasRenderingContext2D, scene!, samples[i].t, command.task)
    } else {
      const bytes = jpegBytes(take.frames![i])
      const image = await loadImage(bytes)
      if (image.width !== width || image.height !== height) throw Error('Unexpected decoded size')
      ctx.drawImage(image, 0, 0)
    }
    return ctx.getImageData(0, 0, width, height)
  })
  memoryCheck()
  return report
}

function examples() {
  const ctx = createCanvas(320, 180).getContext('2d') as unknown as CanvasRenderingContext2D
  const command = localCommand('Move the red block into the blue bin.')
  const task = command.task
  if (!task) throw Error('Invalid example task')
  return (['clean', 'detour', 'return'] as const).map(scene => {
    memoryCheck()
    return makeTake({ command: { ...command, task }, scene, origin: 'fixture',
      samples: simulate(ctx, scene, task) })
  })
}

async function handle(request: PixelRequest): Promise<PixelResponse> {
  try {
    return request.kind === 'examples'
      ? { kind: 'examples', takes: examples() }
      : { kind: 'report', report: await inspect(request.take) }
  } catch (error) {
    // Do not serialize decoder exceptions or a schema error containing input data.
    return { kind: 'error', code: error instanceof Limit ? 'LIMIT' : 'INVALID' }
  }
}

process.once('disconnect', () => process.exit(1))
process.once('message', async (request: PixelRequest) => {
  const response = await handle(request)
  process.send!(response, (error: Error | null) => process.exit(error ? 1 : 0))
})
