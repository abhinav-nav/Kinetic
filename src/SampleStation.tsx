import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,FlaskConical,RotateCcw} from 'lucide-react'
import {openSample,forgetSample,type SampleSnapshot} from './sampleApi.ts'
import {SampleReview} from './SampleReview.tsx'
import {TeamError} from './workspaceApi.ts'
import './workspace.css'

type State={mode:'opening'|'closed'|'offline'|'error',message?:string}|{mode:'active',initial:SampleSnapshot}

export default function SampleStation(){
 const [state,set]=useState<State>({mode:'opening'})
 const opening=useRef(false)
 function leave(message?:string){
  forgetSample()
  set({mode:'closed',message})
  window.scrollTo(0,0)
 }
 async function start(){
  if(opening.current)return
  opening.current=true
  set({mode:'opening'})
  try{
   const initial=await openSample()
   set({mode:'active',initial})
  }catch(error){
   if(error instanceof TeamError&&error.status===401)leave(error.message)
   else if(error instanceof TeamError&&error.status===404)set({mode:'offline'})
   else set({mode:'error',message:error instanceof TeamError?error.message:'Check the local station and try again.'})
  }finally{opening.current=false}
 }
 useEffect(()=>{
  document.title='Kinetic · Sample review'
  void start()
  // Restoring an older page from browser history must revalidate its
  // sample credential, including after an explicit exit in another view.
  const restore=(e:PageTransitionEvent)=>{if(e.persisted)window.location.reload()}
  window.addEventListener('pageshow',restore)
  return ()=>window.removeEventListener('pageshow',restore)
 },[])
 const loading=state.mode==='opening'
 const offline=state.mode==='offline'
 return <section className="kw" aria-label="Sample review">
  {state.mode==='active'?<>
   <SampleReview key={state.initial.project.id} initial={state.initial} leave={leave}/>
   <p className="kw-hint sample-source">{state.initial.packaged?'Offline reviewer · Pixel reports were measured from the three simulations when this package was built.':'Local station · Pixel reports are measured once from the three simulations and reused for this server session.'}</p>
  </>:
   <div className="panel kw-welcome">
    <small><FlaskConical size={16}/> ROBOTICS DATA REVIEW</small>
    <h1>{loading?'Three clips end correctly. Which would you keep?':offline?'Open the full station':state.mode==='closed'?'Sample closed':'Could not open the sample'}</h1>
    <p role={state.mode==='error'?'alert':'status'}>{loading?
     'Preparing three synthetic transfers and their pixel checks. No account, camera or speech credits needed.':
     offline?'This build does not support sample review. Open the latest Kinetic package and retry.':
     state.message||'The sample is closed. No decisions were added to a team project.'}</p>
    {loading?<progress aria-label="Preparing sample review"/>:<div className="kw-actions">
     {!offline&&<button className="primary" onClick={()=>void start()}><RotateCcw/> {state.mode==='error'?'Try again':'Start new sample'}</button>}
     <a className="secondary" href="/"><ArrowLeft/> Return to Kinetic</a>
    </div>}
   </div>}
 </section>
}
