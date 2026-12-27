// Built only into the server with SDK console logging removed. No phone calls.
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {ConversationAgent,InteractionType} from '@sarvam/voice-agents-sdk'
import {z} from 'zod'
import {recording} from './review-services.ts'
import {DocumentError} from './operator-document.ts'
import {asWave} from '../src/reviewAudio.ts'

const id=z.string().regex(/^[A-Za-z0-9_-]{3,100}$/)
export const interview=z.strictObject({
 kind:z.literal('interview'),org_id:id,workspace_id:id,app_id:id,version:z.number().int().positive().max(100000),
 episode:z.number().int().min(0).max(2147483647),
 input:z.discriminatedUnion('mode',[
  z.strictObject({mode:z.literal('chat'),note:z.string().trim().min(5).max(1200)}),
  z.strictObject({mode:z.literal('audio'),audio:z.string().max(641000)})
 ])
})

type Options=ConstructorParameters<typeof ConversationAgent>[0]
type Session=Pick<ConversationAgent,'start'|'stop'|'waitForConnect'|'sendText'|'sendAudio'>
const timeout=()=>new DocumentError(504,'No complete answer from Voice Agents. Recheck your workspace, committed version and key before retrying.')

// One question per session prevents context from leaking across episodes.
export async function askReviewer(key:string,data:z.infer<typeof interview>,connect:(options:Options)=>Session=o=>new ConversationAgent(o)){
 const {org_id,workspace_id,app_id,version,input,episode}=data
 const pcm=input.mode==='audio'?recording(input.audio).subarray(44):null
 const chunks:Buffer[]=[]
 let question='',answer='',streamed='',answerAt=0,active=false,bytes=0
 let ready=false,connected=false,greeted=false,finished=0,overflow=false
 function clearReply(){
  chunks.length=0;bytes=0;answer='';finished=0;overflow=false
 }
 const greeting='Review episode '+episode+'.'
 function capture(text:string){
  const s=text.trim()
  if(!active||!s||s===greeting||s.length>2100)return
  answer=s
  answerAt=Date.now()
 }
 const bot=connect({apiKey:key,platform:'node',
  config:{org_id,workspace_id,app_id,version,user_identifier:randomUUID(),user_identifier_type:'custom',
   interaction_type:pcm?InteractionType.CALL:InteractionType.CHAT,input_sample_rate:16000,output_sample_rate:16000,
   initial_bot_message:greeting,agent_variables:{user_name:'Kinetic',episode:String(episode)}},
  stateCallback:async state=>{if(state==='connected')connected=true},
  audioInterface:pcm?{async start(){ready=true},async stop(){},interrupt:clearReply,
   async output(a){
    if(!active||!question||finished||!a.length)return
    if(bytes+a.length>800000){overflow=true;return}
    chunks.push(Buffer.from(a));bytes+=a.length
   }}:undefined,
  audioCallback:async m=>{
   // Samvaad can stream ambient room noise between turns. Packet silence is not an endpoint.
   if(m.status!=='completed')return
   if(!active){if(connected)greeted=true;return}
   if(answer&&bytes&&!finished)finished=Date.now()
  },
  transcriptCallback:async m=>{
   if(!active)return
   if(m.role==='user'){
    const heard=m.content.trim()
    if(!heard)return
    if(pcm&&question!==heard)clearReply()
    question=heard
   }
   if(m.role==='bot'&&(!pcm||question))capture(m.content)
  },
  textCallback:async m=>{
   if(!active||pcm)return
   if('status' in m){streamed+=m.text;if(m.status==='completed')capture(streamed)}
   else capture(m.text)
  }
 })
 const expiry=Date.now()+50000
 let timer:ReturnType<typeof setTimeout>|undefined,cancelled=false
 async function run(){
  await bot.start()
  if(cancelled){await bot.stop();throw timeout()}
  if(pcm){
   // Send silence as soon as the transport opens. The live call acknowledges the
   // interaction after receiving media. Keep the operator recording out of the greeting.
   const introLimit=Date.now()+12000
   const silence=Buffer.alloc(640)
   while(!cancelled&&!greeted&&Date.now()<introLimit){
    if(ready)await bot.sendAudio(silence)
    await delay(20)
   }
   if(!connected||!greeted)throw timeout()
   await delay(350)
  }else{
   if(!await bot.waitForConnect(9))throw timeout()
   await delay(850)
  }
  if(cancelled)throw timeout()
  active=true
  if(input.mode==='chat'){
   question=input.note
   await bot.sendText('Episode '+episode+'. '+question)
  }else if(pcm){
   // Send 20 ms mono frames and enough trailing silence to finalize recognition.
   const start=Date.now()
   for(let i=0;i<pcm.length+48000&&!cancelled;i+=640){
    await bot.sendAudio(i<pcm.length?pcm.subarray(i,i+640):Buffer.alloc(640))
    await delay(Math.max(0,start+i/32+20-Date.now()))
   }
  }
  while(!cancelled&&Date.now()<expiry){
   if(overflow)throw new DocumentError(502,'Voice answer too long. Ask a shorter question.')
   if(answer&&question&&(pcm?finished&&Date.now()-finished>250:Date.now()-answerAt>260)){
    return {answer,question:question.slice(0,1600),...(bytes?{audio:Buffer.from(asWave(Buffer.concat(chunks))).toString('base64')}:{})}
   }
   await delay(140)
  }
  throw timeout()
 }
 try{
  return await Promise.race([run(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(timeout()),51000)})])
 }catch(err){
  if(err instanceof DocumentError)throw err
  throw new DocumentError(502,'Voice Agents could not connect. Use a Samvaad workspace key and a committed agent with SDK access.')
 }finally{
  cancelled=true;active=false;clearTimeout(timer)
  await Promise.race([bot.stop().catch(()=>{}),delay(1200)])
 }
}
