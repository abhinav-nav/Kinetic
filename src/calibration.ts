import {z} from 'zod'
import type {Pixels} from './engine.ts'

/** Normalized edge coordinates. The center of camera pixel i is (i + 0.5) / width. */
export type Point = { x:number; y:number }
export type Corners = [Point, Point, Point, Point]
export type Calibration = { version:1; corners:Corners }
export type Matrix = [number, number, number, number, number, number, number, number, number]

const dimension = z.number().finite().min(0).max(1)
const corner = z.strictObject({x:dimension,y:dimension})
const rawCalibration = z.strictObject({
  version:z.literal(1),
  corners:z.tuple([corner,corner,corner,corner]),
})
const cross = (a:Point,b:Point) => a.x*b.y-a.y*b.x
const diff = (a:Point,b:Point) => ({x:a.x-b.x,y:a.y-b.y})
const pixelLength = (p:Point) => Math.hypot(640*p.x,360*p.y)

function determinant([a,b,c,d,e,f,g,h,i]:Matrix) {
  return a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g)
}

export function project(m:Matrix,p:Point):Point {
  const [a,b,c,d,e,f,g,h,i]=m
  const denom=g*p.x+h*p.y+i
  if(!Number.isFinite(denom)||Math.abs(denom)<1e-10)throw Error('Point lies on the projective horizon.')
  return {x:(a*p.x+b*p.y+c)/denom,y:(d*p.x+e*p.y+f)/denom}
}

/** Solve square → quad in normalized coordinates. Rows order x, y, homogeneous scale. */
function solve(corners:Corners) {
  const [tl,tr,br,bl]=corners
  const right=diff(tr,br),bottom=diff(bl,br)
  const skew=diff(diff(tl,tr),diff(bl,br))
  const det=cross(right,bottom)
  const g=cross(skew,bottom)/det,h=cross(right,skew)/det
  const H:Matrix=[
    tr.x*(1+g)-tl.x,bl.x*(1+h)-tl.x,tl.x,
    tr.y*(1+g)-tl.y,bl.y*(1+h)-tl.y,tl.y,
    g,h,1,
  ]
  return H
}

function geometry(corners:Corners) {
  const sides=corners.map((p,i)=>diff(corners[(i+1)%4],p))
  const lengths=sides.map(pixelLength)
  if(lengths.some((l,i)=>l<(i%2===0?120:72)))throw Error('Corners are too close. Move the camera closer or spread out the markers.')
  if(sides[0].x<=0||sides[1].y<=0||sides[2].x>=0||sides[3].y>=0){
    throw Error('Mark the corners clockwise, starting at the top left.')
  }
  let minSine=1
  for(let i=0;i<4;i++){
    const j=(i+1)%4
    const sine=cross(sides[i],sides[j])*640*360/(lengths[i]*lengths[j])
    if(sine<=0)throw Error('The outline crosses itself or folds inward. Use the four outer corners.')
    minSine=Math.min(minSine,sine)
  }
  if(minSine<.3)throw Error('Angle too narrow. Move the camera closer to overhead.')
  const coverage=corners.reduce((sum,p,i)=>sum+cross(p,corners[(i+1)%4]),0)/2
  if(coverage<.2)throw Error('The mat needs to cover at least 20% of the frame.')
  const H=solve(corners)
  // The four extrema of the linear denominator bound the local area scale.
  const W=[1,1+H[6],1+H[6]+H[7],1+H[7]]
  const minW=Math.min(...W),maxW=Math.max(...W),det=determinant(H)
  const minDensity=det/maxW**3
  if(!(minW>1e-6&&minDensity>=.055&&maxW/minW<=2.7)){
    throw Error('Perspective is too steep. Move the camera toward the center of the mat.')
  }
  const [a,b,c,d,e,f,g,h,i]=H
  // Adjugate is projectively equivalent to the inverse and avoids a scale division.
  const inverse:Matrix=[e*i-f*h,c*h-b*i,b*f-c*e,f*g-d*i,a*i-c*g,c*d-a*f,d*h-e*g,b*g-a*h,a*e-b*d]
  return {H,inverse,coverage,minDensity,scaleRatio:(maxW/minW)**3}
}

export const calibrationSchema=rawCalibration.superRefine((cal,ctx)=>{
  try{geometry(cal.corners)}
  catch(error){ctx.addIssue({code:'custom',message:(error as Error).message,path:['corners']})}
})

export function makeCalibration(points:readonly Point[]):Calibration {
  const parsed=calibrationSchema.safeParse({version:1,corners:points})
  if(!parsed.success)throw Error(parsed.error.issues[0]?.message||'Invalid calibration.')
  return parsed.data
}

export function homography(cal:Calibration){
  return geometry(rawCalibration.parse(cal).corners)
}

type MapEntry={signature:string,base:Uint32Array,fx:Float32Array,fy:Float32Array}
const cache=new WeakMap<Calibration,MapEntry>()

// Inverse sampling avoids holes. Rebuild the map only when geometry or resolution changes.
function lookup(cal:Calibration,width:number,height:number):MapEntry{
  const signature=width+'x'+height+' '+JSON.stringify(cal)
  const entry=cache.get(cal)
  if(entry?.signature===signature)return entry
  const {H:[a,b,c,d,e,f,g,h]}=homography(cal)
  const n=width*height
  const base=new Uint32Array(n),fx=new Float32Array(n),fy=new Float32Array(n)
  for(let y=0,k=0;y<height;y++){
    const v=(y+.5)/height
    for(let x=0;x<width;x++,k++){
      const u=(x+.5)/width,denom=g*u+h*v+1
      const sx=Math.max(0,Math.min(width-1,(a*u+b*v+c)*width/denom-.5))
      const sy=Math.max(0,Math.min(height-1,(d*u+e*v+f)*height/denom-.5))
      const ix=Math.min(width-2,Math.floor(sx)),iy=Math.min(height-2,Math.floor(sy))
      base[k]=4*(iy*width+ix)
      fx[k]=sx-ix
      fy[k]=sy-iy
    }
  }
  const next={signature,base,fx,fy}
  cache.set(cal,next)
  return next
}

/** Rectify RGBA pixels into the station view. The input and output grids are the same size. */
export function rectify(image:Pixels,cal:Calibration):ImageData {
  const {width,height,data:src}=image
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<2||height<2||
    width*height>4096*2160||src.length!==width*height*4){
    throw Error('Expected an RGBA camera frame between 2 × 2 and 4096 × 2160 pixels.')
  }
  const {base,fx,fy}=lookup(cal,width,height)
  const out=new ImageData(width,height),dst=out.data,stride=4*width
  for(let k=0,j=0;k<base.length;k++,j+=4){
    const q=base[k],ax=fx[k],ay=fy[k]
    const w00=(1-ax)*(1-ay),w01=ax*(1-ay),w10=(1-ax)*ay,w11=ax*ay
    for(let channel=0;channel<4;channel++){
      const p=q+channel
      dst[j+channel]=src[p]*w00+src[p+4]*w01+src[p+stride]*w10+src[p+stride+4]*w11
    }
  }
  return out
}
