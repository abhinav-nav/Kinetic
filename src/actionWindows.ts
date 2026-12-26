import {strToU8,zipSync} from 'fflate'
import type {Pack} from './field.ts'

export type WindowShape={history:number,horizon:number}
export const defaultWindows:WindowShape={history:2,horizon:16}
type Partition='train'|'validation'
type Episode={split:string,rows:number,episode:number,first:number,cameras:{first:number}[]}
type Numeric=Int32Array|Float64Array|Float32Array|Uint8Array
type Specs={states:string[],actions:string[],cameras:string[]}

function check({history,horizon}:WindowShape){
 if(!Number.isInteger(history)||history<1||history>8||!Number.isInteger(horizon)||horizon<1||horizon>64)
  throw Error('Use 1–8 observation frames and 1–64 action steps.')
}
export function countWindows(items:Episode[],part:Partition,shape:WindowShape){
 check(shape)
 const clips=items.filter(x=>x.split===part)
 const left=shape.history-1,right=shape.horizon-1
 let anchors=0,padded=0,crossings=0,maskedActions=0,maskedStates=0
 function slots(width:number,length:number){
  const n=Math.min(width,length)
  return n*width-n*(n-1)/2
 }
 for(const [i,{rows}] of clips.entries()){
  anchors+=rows
  padded+=Math.min(rows,left+right)
  // Count anchors that would touch a different episode if padding were applied
  // only at the two outer ends of the concatenated partition.
  crossings+=Math.min(rows,(i?left:0)+(i+1<clips.length?right:0))
  maskedStates+=slots(left,rows)
  maskedActions+=slots(right,rows)
 }
 return {anchors,full:anchors-padded,padded,crossings,maskedActions,maskedStates}
}
export function bytesPerAnchor(p:Specs,{history,horizon}:WindowShape){
 return 3*4+8+4*(p.actions.length+p.states.length+p.cameras.length)+5*(history+horizon)
}
export const maxArrayBytes=64*1024*1024

// NumPy NPY 1.0, C-order. All keys and dtypes are fixed. No object arrays or pickle.
function npy(values:Numeric,rows:number,cols?:number){
 const descr=values instanceof Int32Array?'<i4':values instanceof Float64Array?'<f8':values instanceof Float32Array?'<f4':'|b1'
 if(values.length!==rows*(cols??1))throw Error('Incorrect NumPy dimensions')
 const shape=cols===undefined?'('+rows+',)':'('+rows+', '+cols+')'
 const dict="{'descr': '"+descr+"', 'fortran_order': False, 'shape': "+shape+", }"
 const offset=Math.ceil((10+dict.length+1)/64)*64
 const bytes=new Uint8Array(offset+values.byteLength)
 bytes.set([147,78,85,77,80,89,1,0])
 new DataView(bytes.buffer).setUint16(8,offset-10,true)
 bytes.set(strToU8(dict.padEnd(offset-11)+'\n'),10)
 bytes.set(new Uint8Array(values.buffer,values.byteOffset,values.byteLength),offset)
 if(new Uint8Array(new Uint16Array([1]).buffer)[0]!==1&&values.BYTES_PER_ELEMENT>1){
  const step=values.BYTES_PER_ELEMENT
  for(let n=offset;n<bytes.length;n+=step)bytes.subarray(n,n+step).reverse()
 }
 return bytes
}
function integer(n:number){
 if(!Number.isSafeInteger(n)||n<0||n>2147483647)throw Error('Index outside the supported Int32 range.')
 return n
}
function partition(p:Pack,items:Episode[],part:Partition,shape:WindowShape,lines:string[]){
 const {history:H,horizon:K}=shape
 const rows=lines.length-1,A=p.actions.length,S=p.states.length,C=p.cameras.length
 const ep=new Int32Array(rows),frame=new Int32Array(rows),task=new Int32Array(rows),time=new Float64Array(rows)
 const states=new Float32Array(rows*S),actions=new Float32Array(rows*A),cameras=new Int32Array(rows*C)
 const stateRow=new Int32Array(rows*H),actionRow=new Int32Array(rows*K)
 const statePad=new Uint8Array(rows*H),actionPad=new Uint8Array(rows*K)
 let offset=0
 for(const clip of items){
  if(clip.split!==part)continue
  const last=offset+clip.rows-1
  if(last>=rows||clip.rows<1)throw Error('Invalid episode interval for arrays')
  for(let t=offset;t<=last;t++){
   const words=lines[t+1].split(',')
   const values=words.map(Number)
   if(values.length!==4+A+S||words.some(w=>!w.trim())||!values.every(Number.isFinite)||
      values[0]!==clip.episode||values[1]!==clip.first+t-offset||Math.abs(values[2]*p.fps-values[1])>.1)
    throw Error('Invalid numeric training row')
   ep[t]=integer(values[0]);frame[t]=integer(values[1]);time[t]=values[2];task[t]=integer(values[3])
   for(let j=0;j<C;j++)cameras[t*C+j]=integer(frame[t]+clip.cameras[j].first)
   for(let j=0;j<A;j++)actions[t*A+j]=values[4+j]
   for(let j=0;j<S;j++)states[t*S+j]=values[4+A+j]
   for(let j=0;j<H;j++){
    const want=t-H+1+j
    stateRow[t*H+j]=Math.max(offset,want)
    statePad[t*H+j]=Number(want<offset)
   }
   for(let j=0;j<K;j++){
    const want=t+j
    actionRow[t*K+j]=Math.min(last,want)
    actionPad[t*K+j]=Number(want>last)
   }
  }
  offset+=clip.rows
 }
 if(offset!==rows||!states.every(Number.isFinite)||!actions.every(Number.isFinite))throw Error('Training data cannot be represented in arrays')
 return zipSync({
  'episode_index.npy':npy(ep,rows),'frame_index.npy':npy(frame,rows),'task_index.npy':npy(task,rows),
  'timestamp.npy':npy(time,rows),'camera_frame.npy':npy(cameras,rows,C),
  'state.npy':npy(states,rows,S),'action.npy':npy(actions,rows,A),
  'state_row.npy':npy(stateRow,rows,H),'action_row.npy':npy(actionRow,rows,K),
  'state_is_pad.npy':npy(statePad,rows,H),'action_is_pad.npy':npy(actionPad,rows,K)
 },{level:3,mtime:new Date(2020,0,1)})
}

export function buildWindows(p:Pack,items:Episode[],shape:WindowShape,lines:Record<Partition,string[]>){
 check(shape)
 const total=lines.train.length+lines.validation.length-2
 if(total*bytesPerAnchor(p,shape)>maxArrayBytes)throw Error('Choose a shorter horizon or export CSV only.')
 const info={version:'kinetic.windows.v1',history:shape.history,horizon:shape.horizon,
  train:countWindows(items,'train',shape),validation:countWindows(items,'validation',shape),
  indexing:'Row indices are zero-based within each NPZ partition. Gather state[state_row] ending at the current frame and action[action_row] beginning at the current frame.',
  padding:'Nearest retained frame repeated at episode boundaries. True means padding. Ignore padded states and exclude padded actions from loss.',
  isolation:'Crossings count anchors that would mix episodes in a flat partition with only outer padding. Exported indices stay within retained episode ranges.',
  channels:'Use the action, state and camera ordering in manifest.json. Camera frame is the original source offset. Task IDs point to training/tasks.jsonl.'}
 return {
  'training/windows.json':strToU8(JSON.stringify(info,null,2)),
  'training/train.npz':partition(p,items,'train',shape,lines.train),
  'training/validation.npz':partition(p,items,'validation',shape,lines.validation)
 }
}
