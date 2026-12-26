import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {zipSync,unzipSync,strToU8} from 'fflate'
import {fromField} from '../../src/desk.ts'
import {fieldData} from '../../src/field.ts'
import {attach} from '../../src/mining.ts'
import {plan,exportSplit} from '../../src/training.ts'
import {keys} from './evidence.ts'

const out=process.argv[2]??'.runtime/robotics'
mkdirSync(out,{recursive:true})
const files:Record<string,Uint8Array>={}
const summary=[]
const options={semantic:true,trim:false,pending:true}
for(const key of keys){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(bytes.toString('utf8')),key)
 await attach(d,new Uint8Array(bytes).buffer,key)
 const data=fromField(d)
 const {train,validation,pending,rows,items}=plan(data,options)
 const groups=new Set(items.filter(x=>x.split==='train').map(x=>x.group))
 if(items.some(x=>x.split==='validation'&&groups.has(x.group)))throw Error('Shared recording across splits.')
 const zip=exportSplit(data,options)
 for(const [name,file] of Object.entries(unzipSync(zip)))files[key+'/'+name]=file
 summary.push({key,train,validation,pending,withheld:items.length-train-validation,rows,
  source:d.field.pack.repo,revision:d.field.pack.revision,license:d.field.pack.license})
}
files['summary.json']=strToU8(JSON.stringify(summary,null,2))
files['benchmark.json']=readFileSync('src/mining-bench.json')
files['read_training.py']=readFileSync('scripts/semantic/read_training.py')
files['README.md']=strToU8(`# Kinetic training drafts

All proposals in this archive are **unreviewed**. Review the evidence before using them. No robot success or safety has been established. Open the recordings in Kinetic, choose Training labels, confirm or exclude each episode, and download a new split with the draft option off.

## Read an export

Run \`python3 read_training.py ur5 --allow-draft\` in this extracted directory to validate and count the examples. Substitute so101 or d1v1 to read the other datasets. Without --allow-draft the reader refuses pending labels. Import the examples function from Python to iterate one sample at a time. Pass a single extracted station export directory as the first argument.

Each dataset has its own task vocabulary and numeric channels. Use training/tasks.jsonl with training/train.csv and training/validation.csv. Each training/annotations.jsonl record links a label to its original task, review status and evidence frames. The root CSVs retain the original task indices. The manifest includes source offsets, viewing file checksums, the dataset revision and group assignments. Source recordings with known links stay together. The SO-101 sources provide no session IDs.

Video is referenced, not included. Add camera.first to frame_index to locate a frame in camera.original. Use pinned source URLs and licenses in the manifests. Derived from EvntCN, Z0217 and Luc Salommez under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Kinetic flattened the arrays, partitioned episodes and proposed labels. No trimming was applied here.

See summary.json for split counts and benchmark.json for the exploratory measurements. The selected frames and repeated prompts are not an independent policy evaluation.
`)
writeFileSync(join(out,'Kinetic-semantic-benchmark.json'),files['benchmark.json'])
writeFileSync(join(out,'Kinetic-training-drafts.zip'),zipSync(files,{level:6,mtime:new Date(2020,0,1)}))
console.table(summary.map(({key,train,validation,pending,withheld,rows})=>({key,train,validation,pending,withheld,rows})))
