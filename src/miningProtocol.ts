import type {Crop} from './cropEvidence.ts'

export const maxJobImages=192
export const maxJobEpisodes=100
export const maxJobBytes=24*1024*1024
export type MiningTerms={configured:boolean,available:number}
export type JobInput={id:string,manifest:string,source:string,images:Crop[]}&(
 {mode:'cached'}|{mode:'live',share:true,spend:true,limit:number}
)
export type MiningStatus={
 id:string,source:string,mode:'cached'|'live',
 state:'running'|'stopping'|'done'|'cancelled'|'failed',
 phase:'wrist'|'table'|'instructions'|'neighbors'|'validation',
 progress:number,total:number,requests:number,cached:number,estimated:number,
 error?:string,sidecar?:string
}
