import test from 'node:test'
import assert from 'node:assert/strict'
import {createCanvas,ImageData as NativeImageData} from '@napi-rs/canvas'
import {calibrationSchema,homography,makeCalibration,project,rectify,type Corners,type Point} from '../src/calibration.ts'
import {tracker,evaluate,bins,homes,type Sample} from '../src/engine.ts'

// The server-side test runner lacks the browser ImageData constructor.
if(typeof ImageData==='undefined')Object.defineProperty(globalThis,'ImageData',{value:NativeImageData,configurable:true})

const unit:Corners=[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}]
// Independent camera model. The far edge is shorter than the near edge.
const camera=({x,y}:Point)=>({
  x:(.73*x-.14*y+.21)/(1+.08*x-.23*y),
  y:(.04*x+.6*y+.12)/(1+.08*x-.23*y),
})
const points=unit.map(camera)
const c=makeCalibration(points)
const epsilon=(a:number,b:number,tol=1e-10)=>assert(Math.abs(a-b)<tol,`${a} is not within ${tol} of ${b}`)
test('four corners recover independent projective points and their inverse',()=>{
  const {H,inverse,coverage,scaleRatio}=homography(c)
  assert(coverage>.4&&coverage<.8)
  assert(scaleRatio>1)
  for(let i=0;i<=20;i++)for(let j=0;j<=20;j++){
    const p={x:i/20,y:j/20}
    const expected=camera(p)
    const mapped=project(H,p),recovered=project(inverse,expected)
    epsilon(mapped.x,expected.x);epsilon(mapped.y,expected.y)
    epsilon(recovered.x,p.x);epsilon(recovered.y,p.y)
  }
})
test('identity preserves all pixels and channels, including the last row and column',()=>{
  const frame=new ImageData(640,360)
  for(let i=0;i<frame.data.length;i++)frame.data[i]=(i*61+7)%256
  const cal=makeCalibration(unit)
  const corrected=rectify(frame,cal)
  assert.deepEqual(corrected.data,frame.data)
  assert.notEqual(corrected.data,frame.data)
  assert.equal(corrected.width,640)
  assert.equal(corrected.height,360)
  const resized=new ImageData(160,90)
  resized.data.fill(55)
  assert.deepEqual(rectify(resized,cal).data,resized.data)
})
test('subpixel bilinear sampling and cache invalidation after editable geometry changes',()=>{
  const cal=makeCalibration(unit),frame=new ImageData(8,8)
  frame.data[0]=240
  assert.equal(rectify(frame,cal).data[0],240)
  // Move the left edge inward. At the first output pixel center the source is half a pixel right.
  cal.corners[0].x=cal.corners[3].x=1/15
  assert.equal(rectify(frame,cal).data[0],120)
  assert.equal(frame.data[0],240)
  assert.throws(()=>rectify({width:8,height:9,data:frame.data},cal))
})
test('malformed, folded, non-finite, crowded, mirrored and grazing views fail closed',()=>{
  const [a,b,d,e]=unit
  const invalid=[
    [],[a,b,d],[a,b,d,e,e],[a,a,d,e],[a,e,d,b],[a,d,b,e],[a,b,{x:.2,y:.3},e],
    [{x:-.01,y:0},b,d,e],[a,{x:Infinity,y:0},d,e],
    [a,{x:.1,y:.01},d,e],[a,{x:.4,y:0},{x:.4,y:.4},{x:0,y:.4}],
    [{x:.38,y:.1},{x:.62,y:.1},d,e],
  ]
  for(const corners of invalid){
    assert.throws(()=>makeCalibration(corners))
    assert.equal(calibrationSchema.safeParse({version:1,corners}).success,false)
  }
  assert.equal(calibrationSchema.safeParse({version:2,corners:unit}).success,false)
  assert.equal(calibrationSchema.safeParse({version:1,corners:unit,extra:true}).success,false)
})

function projectedClip(detour:boolean){
  const width=320,height=180
  const ctx=createCanvas(width,height).getContext('2d')
  const measure=tracker(width,height)
  const uncorrected:Sample[]=[],corrected:Sample[]=[]
  let maxErrorPixels=0
  for(let t=0;t<=3100;t+=100){
    const u=Math.min(1,Math.max(0,(t-1700)/700))
    const v=detour?Math.max(0,1-Math.abs(t-1100)/500):0
    const centers={
      red:{x:homes.red.x*(1-u)+bins.blue.x*u,y:homes.red.y*(1-u)+bins.blue.y*u},
      green:{x:homes.green.x+v*.21,y:homes.green.y-v*.14},
    }
    ctx.fillStyle='#d3d8d7';ctx.fillRect(0,0,width,height)
    for(const color of ['red','green'] as const){
      const center=centers[color]
      ctx.fillStyle=color==='red'?'#e6473b':'#22be78'
      ctx.beginPath()
      unit.forEach(({x,y},i)=>{
        const p=camera({x:center.x+(x-.5)*.09,y:center.y+(y-.5)*.16})
        if(!i)ctx.moveTo(width*p.x,height*p.y)
        else ctx.lineTo(width*p.x,height*p.y)
      })
      ctx.closePath();ctx.fill()
    }
    const raw=ctx.getImageData(0,0,width,height)
    uncorrected.push(measure(raw,t))
    const s=measure(rectify(raw,c),t)
    corrected.push(s)
    for(const k of ['red','green'] as const){
      const p=s[k]
      assert(p)
      const dx=(p.x-centers[k].x)*width,dy=(p.y-centers[k].y)*height
      maxErrorPixels=Math.max(maxErrorPixels,Math.hypot(dx,dy))
    }
  }
  return {corrected,uncorrected,maxErrorPixels}
}

for(const detour of [false,true])test('rasterized oblique '+(detour?'detour':'clean transfer')+' recovers track and verdict',t=>{
  const {corrected,uncorrected,maxErrorPixels}=projectedClip(detour)
  const task={object:'red',bin:'blue'} as const
  assert.equal(evaluate(uncorrected,task,true).status,'review')
  assert.equal(evaluate(corrected,task,true).status,detour?'block':'ready')
  t.diagnostic('Maximum rectified centroid error '+maxErrorPixels.toFixed(3)+' px at 320 × 180')
  assert(maxErrorPixels<1.3)
})
