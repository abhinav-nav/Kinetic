// Use the station's exact JS serialization, validation and replay rules.
// Output contains only the clock and decision fields needed by the Python join.
import { readFile } from 'node:fs/promises'
import { unpack } from '../../src/archive.ts'
try {
  const evidence = await readFile(process.argv[2], 'utf8')
  const take = await unpack(evidence)
  const { id, result, origin, review } = take
  const { version, sha256 } = JSON.parse(evidence)
  const time = take.samples.map(s => s.t)
  process.stdout.write(JSON.stringify({ id, result, origin, review, version, sha256, time }))
} catch {
  process.stderr.write('Evidence failed Kinetic schema, checksum or replay validation.\n')
  process.exitCode = 2
}
