// Deterministic integration data, created with the same serializer as the browser.
// No recorded images, robot actions or human data. Run from the repository root.
import {createCanvas} from '@napi-rs/canvas'
import {writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {makeTake,pack} from '../../../src/archive.ts'
import {simulate} from '../../../src/scene.ts'

const task = {object:'red',bin:'blue'} as const
const ctx = createCanvas(320,180).getContext('2d') as unknown as CanvasRenderingContext2D
const take = makeTake({
  command:{text:'Place the red block in blue.', source:'Fixture',task},
  origin:'fixture', scene:'detour', samples:simulate(ctx,'detour',task)
})
take.id = '10000000-0000-4000-8000-000000000007'
take.created = '2000-01-01T00:00:00.000Z'
const evidence = await pack(take)
await writeFile(new URL('./synthetic-export.json',import.meta.url), evidence+'\n')
const rows=['index,episode_index,frame_index,timestamp','127,6,127,3.175']
for(let i=0;i<=280;i++) rows.push([128+i,7,i,(i/40).toFixed(3)].join(','))
rows.push('409,8,0,0.000')
await writeFile(new URL('./index.csv',import.meta.url),rows.join('\n')+'\n')

const manifest = {
  take_id: take.id,
  take_sha256: JSON.parse(evidence).sha256,
  episode_index: 7,
  shard_sha256: createHash('sha256').update(rows.join('\n')+'\n').digest('hex'),
  index_clock_sha256: '117aa5c09b472dc198024b98fb5f69b50d23fa35148a9b3d36eb5e67eb3310fb',
  fps: 40,
  anchors: [0,3000,6000].map(t=>({kinetic_ms:t, recorder_ms:400+t+0.0012*t}))
}
await writeFile(new URL('./anchors.json',import.meta.url), JSON.stringify(manifest,null,2)+'\n')
