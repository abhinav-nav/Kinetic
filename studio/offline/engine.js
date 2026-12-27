const blobs=/*ASSETS*/
const files=/*FILES*/
const code=/*RUNNER*/
const tell=msg=>self.postMessage({msg})
self.fetch=async(input)=>{
 const file=new URL(input.url||input.href||String(input),'https://offline.invalid/').pathname.slice(1)
 if(!Object.hasOwn(blobs,file))throw Error('Undeclared file '+file)
 const bytes=Uint8Array.from(atob(blobs[file]),c=>c.charCodeAt(0))
 return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
  {headers:{'Content-Type':file.endsWith('wasm')?'application/wasm':'application/octet-stream'}})
}
self.onmessage=async({data})=>{
 try{
  tell('Opening the built-in Python runtime…')
  const py=await loadPyodide({indexURL:'https://offline.invalid/',stdout:tell,stderr:()=>{}})
  tell('Loading NumPy…')
  await py.loadPackage('numpy',{messageCallback:()=>{}})
  py.FS.mkdir('studio')
  for(const [name,body] of Object.entries(files))py.FS.writeFile(name,body)
  const path=data.json?'data.jsonl':'data.csv'
  py.globals.set('reference',!!data.reference)
  py.globals.set('holds',!!data.holds)
  py.globals.set('project_json',data.project||'')
  py.globals.set('review_json',data.review||'')
  if(data.reference){
   const telemetry=await (await self.fetch('ur5.npz')).arrayBuffer()
   py.FS.writeFile('studio/ur5.npz',new Uint8Array(telemetry))
  }else py.FS.writeFile(path,new Uint8Array(data.input))
  py.globals.set('path',path)
  py.globals.set('columns',data.columns)
  py.globals.set('epochs',data.epochs)
  tell('Validating episodes…')
  await py.runPythonAsync(code)
  const bytes=py.FS.readFile('policies.zip')
  const metrics=JSON.parse(py.FS.readFile('out/metrics.json',{encoding:'utf8'}))
  self.postMessage({bytes,metrics},[bytes.buffer])
 }catch(e){
  const lines=String(e).split('\n').filter(Boolean)
  self.postMessage({error:lines.at(-1).replace(/^ValueError: /,'').slice(0,260)})
 }
}
