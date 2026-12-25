
const by=id=>document.getElementById(id),langs=['English','Hindi','Hinglish'],verdict=['Ready','Wrong block','Wrong bin','Review','Clarify','Error'],parses=['Exact','Wrong','Abstained'],sets=[
['Move the red block to the blue bin.','लाल ब्लॉक नीले डिब्बे में रखो।','लाल block को blue bin में रखो।'],
['Put the green block in the gold bin.','हरा ब्लॉक सुनहरे डिब्बे में रखो।','Green block सुनहरे bin में रखो।'],
['Put the green block in the blue bin.','हरे ब्लॉक को नीले डिब्बे में डालो।','Green वाला नीले bin में डालो।'],
['Use the red block, not the green one. Put it in the gold bin.','हरा नहीं, लाल ब्लॉक सुनहरे डिब्बे में रखो।','Green नहीं, red block को gold bin में रखो।'],
['Move that block to the blue bin.','वो ब्लॉक नीले डिब्बे में रखो।','वो वाला blue bin में डालो।'],
['Move the red block to the gold bin.','लाल ब्लॉक सुनहरे डिब्बे में रखो।','Red block को gold bin में रखो।']
],cases=[
[0,'Red to blue. Leave green still.',0],[1,'Green to gold. Pause midway, then finish.',0],[2,'Green to blue. Pass over gold without stopping.',0],[3,'After the spoken correction, move only red to gold.',0],
[0,'Move green away from home. Keep red visible and still.',1],[1,'Move red toward gold. Leave green still.',1],
[2,'Move green to gold and leave it there.',2],[5,'Leave red in blue until the verdict.',2],
[0,'Cover both blocks for two seconds during the move, then reveal red in blue.',3],[1,'Stop halfway outside both bins until the time limit.',3],[4,'Give no pointing cue. Do not move either block.',4],[2,'Move both blocks together out of home in the same frames.',3]]
const trials=langs.flatMap((language,j)=>cases.map(([idx,action,v],i)=>({id:['EN','HI','HX'][j]+'-'+String(i+1).padStart(2,'0'),language,prompt:sets[idx][j],action,expected:verdict[v]})))
const key='kinetic.bench.v1',empty=()=>({version:1,run:'',rows:{}});let data=empty()
function validate(d){if(!d||d.version!==1||typeof d.run!=='string'||!d.rows||typeof d.rows!=='object'||Array.isArray(d.rows))throw Error();let clean=empty();clean.run=d.run.slice(0,90)
for(const [id,r] of Object.entries(d.rows)){if(!trials.some(t=>t.id===id)||!r||typeof r!=='object'||(r.actual&&!verdict.includes(r.actual))||(r.parse&&!parses.includes(r.parse))||(r.ms!==''&&r.ms!=null&&(!Number.isFinite(+r.ms)||+r.ms<0)))throw Error()
clean.rows[id]={actual:r.actual||'',parse:r.parse||'',ms:String(r.ms??''),note:String(r.note??'').slice(0,240)}}return clean}
try{data=validate(JSON.parse(localStorage.getItem(key)||JSON.stringify(empty())));by('save').textContent='LOCAL ONLY'}catch{by('save').textContent='SAVE JSON TO KEEP DATA'}
const save=()=>{try{localStorage.setItem(key,JSON.stringify(data));by('save').textContent='SAVED LOCALLY'}catch{by('save').textContent='SAVE JSON TO KEEP DATA'}}
const read=t=>data.rows[t.id]||{}, combined=()=>trials.map(t=>({...t,...read(t)})),fraction=(n,d)=>d?n+' / '+d:'—'
function metrics(list){const done=list.filter(t=>t.actual),good=done.filter(t=>t.expected==='Ready'),bad=done.filter(t=>t.expected!=='Ready'),correct=done.filter(t=>t.expected===t.actual),alerted=correct.filter(t=>t.actual.startsWith('Wrong')),times=alerted.filter(t=>t.ms!==''&&t.ms!=null).map(t=>Number(t.ms)).sort((a,b)=>a-b)
return {logged:done.length,exact:correct.length,clean:good.filter(t=>t.actual==='Ready').length,nclean:good.length,falseReady:bad.filter(t=>t.actual==='Ready').length,nbad:bad.length,timed:times.length,p95:times.length?times[Math.ceil(.95*times.length)-1]:null,flagged:alerted.length,wrong:done.filter(t=>t.expected.startsWith('Wrong')).length}}
function scores(){const rows=combined(),m=metrics(rows)
by('stats').innerHTML=[['Logged',fraction(m.logged,36)],['Exact verdict',fraction(m.exact,m.logged)],['Clean passes',fraction(m.clean,m.nclean)],['False accepts',fraction(m.falseReady,m.nbad)],['Alert p95 · n='+m.timed,m.p95===null?'—':m.p95+' ms']].map(([k,v])=>'<dl><dt>'+k+'</dt><dd>'+v+'</dd></dl>').join('')
by('fill').style.width=(m.logged/36*100)+'%';by('breakdown').textContent=langs.map(l=>{let z=rows.filter(t=>t.language===l&&t.actual),n=metrics(z);return l+' • exact '+fraction(n.exact,n.logged)+' • correct error type '+fraction(n.flagged,n.wrong)+' • exact parse '+fraction(z.filter(t=>t.parse==='Exact'&&t.expected!=='Clarify').length,z.filter(t=>t.parse&&t.expected!=='Clarify').length)}).join('   |   ')}
function render(){by('run').value=data.run;const list=by('list');list.replaceChildren();const m=by('mode').value
const shown=trials.filter(t=>{let a=read(t).actual;return (!by('lang').value||by('lang').value===t.language)&&(m==='all'||m==='open'&&!a||m==='done'&&a||m==='miss'&&a&&a!==t.expected)})
by('count').textContent=shown.length+' TRIALS SHOWN';for(const t of shown){
let e=document.createElement('article'),r=read(t)
e.className=!r.actual?'':r.actual===t.expected?'ok':'miss'
e.innerHTML='<div><div class="eyebrow">'+t.id+' &nbsp; / &nbsp; '+t.language+'</div><h3>'+t.prompt+'</h3><p>'+t.action+'</p><span class="chip">Expected · '+t.expected+'</span></div><div class="fields"></div>'
for(let [k,title,options] of [['actual','First verdict',verdict],['parse','Task parse',parses],['ms','Alert ms'],['note','Evidence ID / notes']]){
let label=document.createElement('label');label.textContent=title;let input=document.createElement(options?'select':'input');if(options){input.add(new Option('—',''));for(const o of options)input.add(new Option(o,o))}else if(k==='ms'){input.type='number';input.min='0';input.step='1'}else{label.className='wide';input.maxLength=240}
input.value=r[k]??'';input.addEventListener(options?'change':'input',()=>{if(k==='ms'&&!input.validity.valid)return;let rec=data.rows[t.id]??={};rec[k]=input.value;save();scores();if(k==='actual'){e.className=!rec.actual?'':rec.actual===t.expected?'ok':'miss';if(m!=='all')render()}})
label.append(input);e.querySelector('.fields').append(label)}
list.append(e)}
if(!shown.length)list.textContent='No trials match this filter.';scores()}
by('lang').onchange=by('mode').onchange=render;by('run').oninput=e=>{data.run=e.target.value;save()}
function download(ext,body,type){let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([body],{type}));a.download='Kinetic-'+(data.run.replace(/[^a-z0-9_-]/gi,'-')||'run')+'.'+ext;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)}
by('json').onclick=()=>download('json',JSON.stringify({...data,metrics:metrics(combined())},null,2),'application/json')
const quote=v=>{let s=String(v??'');if(/^\s*[=+\-@]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
by('csv').onclick=()=>{let keys=['run','id','language','prompt','action','expected','actual','parse','ms','note'];download('csv','\ufeff'+[keys.join(','),...combined().map(t=>keys.map(k=>quote(k==='run'?data.run:t[k])).join(','))].join('\r\n'),'text/csv;charset=utf-8')}
function replace(r){if((Object.keys(data.rows).length||data.run)&&!confirm('Replace this run? Save a JSON copy first if you want to keep it.'))return;data=r;save();by('lang').value='';by('mode').value='all';by('message').textContent='';render()}
by('reset').onclick=()=>replace(empty());by('load').onchange=async e=>{let f=e.target.files[0];if(!f)return;try{if(f.size>1000000)throw Error();replace(validate(JSON.parse(await f.text())))}catch{by('message').textContent='Choose a valid Kinetic v1 JSON run under 1 MB.'}e.target.value=''};render()
