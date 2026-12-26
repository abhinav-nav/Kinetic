import {createRoot} from 'react-dom/client'
import {lazy,Suspense} from 'react'
import './type/brand.css'

const query=new URLSearchParams(location.search)
const station=query.has('station')||query.has('sample')
const failed=()=>({
 default:()=> <main className="boot" role="alert">Kinetic could not load. Check that the station is running. <a href={location.href}>Reload</a></main>
})
// Separate loaders keep Vite's CSS preloads tied to the selected entry.
const Surface=!station?lazy(()=>import('./Home.tsx').catch(failed)):
 import.meta.env.MODE==='web'||['import','projects','project'].includes(query.get('station')??'')?
 lazy(()=>import('./PublicStation.tsx').catch(failed)):lazy(()=>import('./App.tsx').catch(failed))
createRoot(document.getElementById('root')!).render(<Suspense fallback={<div className="boot" role="status">Opening Kinetic…</div>}><Surface/></Suspense>)
