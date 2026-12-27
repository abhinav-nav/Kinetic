import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {zipSync,unzipSync,strToU8} from 'fflate'
import {fromField} from '../../src/desk.ts'
import {fieldData} from '../../src/field.ts'
import {attach} from '../../src/mining.ts'
import {plan,exportSplit,taskCoverage} from '../../src/training.ts'
import {hash} from './gateway.ts'
import {keys} from './evidence.ts'
import {gripTargets,gripCounts} from '../../src/grips.ts'
import {cameraReport} from '../../src/cameraHistory.ts'
import {defaultWindows,countWindows} from '../../src/actionWindows.ts'

const out=process.argv[2]??'.runtime/robotics'
mkdirSync(out,{recursive:true})
const files:Record<string,Uint8Array>={}
const summary=[]
const options={semantic:true,trim:false,pending:true,windows:defaultWindows}
for(const key of keys){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(bytes.toString('utf8')),key)
 await attach(d,new Uint8Array(bytes).buffer,key)
 const data=fromField(d)
 const report=plan(data,options)
 const {train,validation,pending,rows,items}=report
 const groups=new Set(items.filter(x=>x.split==='train').map(x=>x.group))
 if(items.some(x=>x.split==='validation'&&groups.has(x.group)))throw Error('Shared recording across splits.')
 const zip=exportSplit(data,options)
 for(const [name,file] of Object.entries(unzipSync(zip)))files[key+'/'+name]=file
 files[key+'/camera-history.json']=strToU8(JSON.stringify(await cameraReport(data,options,false),null,2)+'\n')
 const grips=gripTargets(data,report)
 const count=(split:string)=>gripCounts(grips.filter(g=>g.split===split),defaultWindows.horizon)
 summary.push({grips:{train:count('train'),validation:count('validation')},key,train,validation,pending,withheld:items.length-train-validation,rows,coverage:taskCoverage(data,report),
  windows:{...defaultWindows,train:countWindows(items,'train',defaultWindows),validation:countWindows(items,'validation',defaultWindows)},
  source:d.field.pack.repo,revision:d.field.pack.revision,license:d.field.pack.license})
}
files['summary.json']=strToU8(JSON.stringify(summary,null,2))
files['benchmark.json']=readFileSync('src/mining-bench.json')
files['read_training.py']=readFileSync('scripts/semantic/read_training.py')
files['forecast.py']=readFileSync('scripts/semantic/forecast.py')
const forecast=readFileSync('src/forecast.json')
const recorded=JSON.parse(forecast.toString('utf8')).datasets
if(keys.every(k=>recorded[k]?.manifestSha256===hash(Buffer.from(files[k+'/manifest.json'])))){
 files['forecast.json']=forecast
 writeFileSync(join(out,'Kinetic-motion-forecast.json'),forecast)
}
const study=readFileSync('src/grip-study.json')
const selected=JSON.parse(study.toString('utf8'))
if(files['forecast.json']&&selected.version==='kinetic.grip-study.v1'&&selected.run===recorded.ur5.run&&
 ['manifest.json','train.csv','validation.csv','training/grips.jsonl','training/annotations.jsonl']
  .every(name=>selected.sha256[name]===hash(Buffer.from(files['ur5/'+name])))){
 files['grip-study.json']=study
 writeFileSync(join(out,'Kinetic-grip-study.json'),study)
}else console.warn('Grip study omitted. Refit with forecast.py --grip-study for the current UR5 split.')
files['README.md']=strToU8(`# Kinetic training drafts

All proposals in this archive are **unreviewed**. Review the evidence before using them. No robot success or safety has been established. Open the recordings in Kinetic, choose Training labels, confirm or exclude each episode, and download a new split with the draft option off.

## Read an export

Run \`python3 read_training.py ur5 --allow-draft\` in this extracted directory to validate and count the examples. Substitute so101 or d1v1 to read the other datasets. Without --allow-draft the reader refuses pending labels. Import the examples function from Python to iterate one sample at a time. Pass a single extracted station export directory as the first argument.

## Inspect action windows

The training folder also includes train.npz, validation.npz and windows.json. Each row anchors two observed states ending at the current sample and sixteen action targets beginning at it. Indices stop at retained episode boundaries. Read with NumPy and keep the padding masks.

\`\`\`python
from read_training import load_windows
data = load_windows("ur5", "train", allow_draft=True)
indices = slice(0, 8)
states = data["state"][data["state_row"][indices]]
actions = data["action"][data["action_row"][indices]]
valid_states = ~data["state_is_pad"][indices]
valid_actions = ~data["action_is_pad"][indices]
\`\`\`

Exclude padded actions from loss. The arrays come from unreviewed drafts. The examples are for checking your pipeline. Run \`python3 read_training.py ur5 --allow-draft --arrays\` to compare both partitions against the source CSVs and verify the boundaries. This optional check requires NumPy.

## Read camera histories

Keep Kinetic-review.zip alongside this extracted folder. With NumPy, FFmpeg and ffprobe installed, run \`python3 read_training.py ur5 --allow-draft --rgb ../Kinetic-review.zip\`. The reader verifies every selected video digest and frame clock and decodes one history per episode. Substitute a prepared folder containing the matching MP4s if you already have them.

\`\`\`python
from read_training import CameraDataset

ds = CameraDataset("ur5", "../Kinetic-review.zip", "train", allow_draft=True)
batch = ds.batch(ds.grip_rows("return")[:8])
print(batch["views"], batch["rgb"].shape, batch["action"].shape)
observed = ~batch["state_is_pad"]
keep = batch["grip_action_mask"]
\`\`\`

The default RGB tensor has shape (8, 2, 2, 224, 224, 3) for this example. Each history ends at the current sample, in the same order as the state rows. Use observed to ignore padded frames in both. Keep masks, action targets and review evidence out of the input. RGB comes from compressed viewing copies fitted to squares with black bars. Use observation_frame to locate an image in camera_proxy and camera_frame to locate it in camera_original. The SO-101 camera offsets apply only to the original videos.

## Check camera history

Each folder contains \`camera-history.json\`. Run \`python3 read_training.py d1v1 --allow-draft --check-history d1v1/camera-history.json\` to recompute counts from the selected rows and compare the manifest. The blue cube draft has 11,923 unchanged histories across 21,113 complete two-frame observations. The count excludes padding and omits excluded episodes. Matching source pixels alone cannot establish a failed grasp or a clock problem.

\`camera_is_repeat\` and \`camera_first_frame\` follow the batch, history and view axes of \`camera_frame\`. The flag compares each source image to the preceding one in that episode. The origin points to the first matching frame, even if a trim removed it. Ignore padding with \`state_is_pad\` and keep the action loss mask separate. The reader uses source indices from preparation. It does not re-decode uncompressed source images.

## Select just the return actions

In UR5 episode 14, frames 42 through 124 are a proposed blue cube placement. Frames 216 through 311 are a proposed red cylinder return. Use \`training/grips.jsonl\` to join each retained interval to an annotation by episode and event order. Inspect the linked earlier wrist and scene references before confirming a return. Frames are original episode positions. The closing frame is included and the opening frame is excluded. UR5 uses binary commands. SO-101 uses estimated gripper valleys. Contact and task success are unverified.

Run \`python3 read_training.py ur5 --allow-draft --grips\` with NumPy installed. For this draft, the code below selects the 668 return rows in the UR5 training partition. Of these, 578 have all 16 actions inside the same grip.

\`\`\`python
import numpy as np
from read_training import load_grips

a = load_grips("ur5", "train", allow_draft=True)
ids = [g["grip_index"] for g in a["grips"] if g["verb"] == "return"]
rows = np.flatnonzero(np.isin(a["grip_index"], ids))
states = a["state"][a["state_row"][rows]]
observed = ~a["state_is_pad"][rows]
actions = a["action"][a["action_row"][rows]]
keep = a["grip_action_mask"][rows]
print(len(rows), keep.all(axis=1).sum())
\`\`\`

Grip IDs are local to one partition. A value of −1 means no grip. Entries in \`keep\` are true only for unpadded actions within the anchor grip. Mask out other positions when computing the per-grip loss. For full-episode training use the regular action padding mask. Never feed future-derived masks, interval ends or outcome labels to a policy as observations. All three archives retain their original actions.

## Test a motion forecast

With NumPy installed, run \`python3 forecast.py . --allow-draft${files['forecast.json']?' --check forecast.json':''}\` to fit and evaluate all three datasets. Use \`python3 forecast.py ur5 --allow-draft\` to inspect one. The script compares a ridge regression using state history to repeating the previous command. It skips padded inputs and targets. Scores use training standard deviations and give each held-out recording or episode equal weight. This diagnostic does not establish the effect of the proposed labels or success on hardware.

${files['grip-study.json']?`## Compare training selections

Run \`python3 forecast.py . --allow-draft --grip-study --check grip-study.json\` to reproduce the UR5 selection study. Remove \`--check grip-study.json\` to print the report. The study compares all training windows with four subsets. Each comparison uses the same model, evaluation frames and units. The folds exclude each training recording with a proposed return in turn, including its other segments. The original validation set stays separate.

At 500 ms the return-only model reduced average command error by 6.7% on returns in two validation recordings. Its error was higher on each of the six returns held out one at a time from train, by 22.5% on average relative to the full model. It also increased whole-motion validation error by 74.8%. Keep the full data available. This small diagnostic does not establish a policy gain. The JSON includes all three offsets, fit sizes, recording IDs by episode, error scales and source fingerprints. Grip timing and proposed labels define the slices. They never enter the predictor.

`:''}## Coverage and provenance

Check training/coverage.json for exact instruction text found only in validation and the recovery counts on each side. Task IDs index text within one export. They are not a guarantee that a training example exists for every label.

“Return” requires an earlier sustained grip on the same color and evidence of displacement across the recording cut. Each paired episode includes prior_grips in training/annotations.jsonl, even if the earlier segment was omitted. These are audit references. Keep them out of the model inputs. The Python reader checks the grouping, wrist intervals and return claims. A flag challenging an earlier object, action or camera observation also blocks its dependent recovery in semantic exports. Look for blockedBy on omitted items. A saved decision in review.json alone does not mean a label is included.

Each dataset has its own task vocabulary and numeric channels. Use training/tasks.jsonl with training/train.csv and training/validation.csv. Each training/annotations.jsonl record links a label to its original task, review status and evidence frames. The root CSVs retain the original task indices. The manifest includes source offsets, viewing file checksums, the dataset revision and group assignments. Source recordings with known links stay together. The SO-101 sources provide no session IDs.

Video is referenced, not included. Add camera.first to frame_index to locate a frame in camera.original. Use pinned source URLs and licenses in the manifests. Derived from EvntCN, Z0217 and Luc Salommez under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Kinetic flattened the arrays, partitioned episodes and proposed labels. No trimming was applied here.

See summary.json for split counts and benchmark.json for the exploratory measurements. The selected frames and repeated prompts are not an independent policy evaluation.
`)
writeFileSync(join(out,'Kinetic-semantic-benchmark.json'),files['benchmark.json'])
writeFileSync(join(out,'Kinetic-training-drafts.zip'),zipSync(files,{level:6,mtime:new Date(2020,0,1)}))
console.table(summary.map(({key,train,validation,pending,withheld,rows})=>({key,train,validation,pending,withheld,rows})))
