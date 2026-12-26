// The portable reviewer cannot decode frames in a native worker. Measure
// the three built-in scenes when packaging and embed only their fixed data.
// This process receives no station path, credentials or uploaded evidence.
import {exampleTakes,recheck} from '../server/recheck.ts'
import {finalFrame} from '../src/engine.ts'
import {validate} from '../src/archive.ts'

const takes=await exampleTakes()
const rows=[]
for(const [index,example] of takes.entries()){
 if(example.origin!=='fixture'||example.scene!==['clean','detour','return'][index]||
    example.frames||example.command.source!=='Local'||!finalFrame(example.samples.at(-1)!,example.command.task))
  throw Error('Invalid sample fixture')
 // Packaging metadata is deterministic. Each rehearsal gets fresh IDs.
 const take=validate({...example,id:'00000000-0000-4000-8000-00000000000'+index,created:'2026-12-26T00:00:00.000Z'})
 const report=await recheck(take)
 const held=report.level==='discrepancy'||take.result.status!=='ready'||report.replay.status!=='ready'
 if(held!==(index!==0)||report.id!==take.id||report.frames.length!==take.samples.length)
  throw Error('Sample measurement does not match its rehearsal')
 rows.push({take,report})
}
if(rows.length!==3)throw Error('Incomplete rehearsal')
process.stdout.write(JSON.stringify(rows))
