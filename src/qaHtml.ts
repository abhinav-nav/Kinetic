import {causes,type Cause} from './insights.ts'
import {simulated,type QAReport,type QAEntry} from './qa.ts'
import {cap,time} from './domain.ts'

const escape=(x:string)=>x.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function table(rows:QAEntry[],group:QAReport['recorded'],title:string){
 if(!rows.length)return ''
 const findings=group.causes.map(c=>causes[c.cause as Cause][0]+' · '+c.count)
 const item=(r:QAEntry)=>{
  const transfer=cap(r.task.object)+' → '+r.task.bin
  const source=r.batch?'Batch '+r.batch.id.slice(0,7)+' / '+r.batch.item:cap(r.origin)
  const flag=r.cause?causes[r.cause][0]:r.visual==='inspect'?'Inspection':'—'
  return '<tr><td><strong>'+escape(r.id.slice(0,8))+'</strong><small>'+escape(source)+'</small></td>'+
   '<td>'+escape(transfer)+'<small>'+r.samples+' samples</small></td>'+
   '<td>'+escape(cap(r.motion))+'<small>'+time(r.decisionMs)+'</small></td>'+
   '<td>'+escape(r.visual?cap(r.visual):'No audit')+'<small>'+escape(flag)+'</small></td>'+
   '<td>'+escape(cap(r.review))+'<small>'+escape(r.reviewedAt?.slice(0,10)??'Awaiting review')+'</small></td>'+
   '<td class="hash">'+escape(r.evidenceSha256.slice(0,12))+'<small>'+(r.integrity==='matched'?'Checked':'First check')+'</small></td></tr>'
 }
 return '<section><h2>'+escape(title)+' <span>'+rows.length+'</span></h2>'+
  '<div class="numbers">'+[[group.accepted,'Accepted'],[group.pending,'Pending'],[group.excluded,'Excluded'],[group.auditHolds,'Audit holds']].map(([v,k])=>
   '<div><b>'+v+'</b>'+k+'</div>').join('')+'</div>'+
  '<p>'+group.motionReady+' motion-ready · '+group.alignmentHolds+' sustained shifts · '+group.auditMissing+' without audit · '+
  group.repeatedInputs+' repeated batch inputs · '+time(group.visibilityLossMs)+' visibility loss · '+time(group.unsampledMs)+' in clock gaps</p>'+
  (findings.length?'<p><strong>Primary findings</strong> &nbsp; '+escape(findings.join(' / '))+'</p>':'')+
  '<div class="scroll"><table><thead><tr><th>Take</th><th>Task</th><th>Motion</th><th>Visual audit</th><th>Review</th><th>SHA-256</th></tr></thead>'+
  '<tbody>'+rows.map(item).join('')+'</tbody></table></div></section>'
}
export function qaHtml(r:QAReport,delivery:'accepted'|'all'='all'){
 const scope=(delivery==='accepted'?'Accepted recordings only · ':'')+(r.batchId?'Batch '+r.batchId:delivery==='accepted'?'Station':'All local takes')
 const absent=r.batches.filter(b=>b.absent.length)
 const warning=[
  ...absent.map(b=>'Batch '+b.id.slice(0,7)+' has '+b.saved+' of '+b.total+' positions. Absent items '+b.absent.join(', ')+'.'),
  ...(r.missingParents.length?[r.missingParents.length+' retry links have no parent in this selection.']:[]),
  ...(r.uncheckedHistory?[r.uncheckedHistory+' older records have no saved checksum to compare against.']:[])
 ]
 return '<!doctype html><html lang="en"><head><meta charset="utf-8">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'+
  '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Kinetic · Review report</title>'+
  '<style>*{box-sizing:border-box}body{font:14px/1.5 system-ui,sans-serif;color:#112e30;background:#edf2ee;margin:0;padding:24px}main{max-width:1020px;background:white;padding:42px;margin:auto;border-radius:18px}header{border-top:6px solid #135648;padding-top:18px}header strong{font-size:20px}h1{font-size:36px;letter-spacing:-.04em;margin:14px 0 2px}h2{font-size:21px;margin:28px 0 12px}span{color:#42665c;font:14px monospace}p,small{color:#485f59}p{margin:10px 0}small{display:block;font-size:11px}aside{padding:8px 16px;background:#fff2dc;border-left:3px solid #ba6528}aside p{color:#754111}.numbers{display:grid;grid-template-columns:repeat(4,1fr);background:#f1f6f1;border-radius:10px;padding:16px;gap:8px}.numbers b{font-size:25px;display:block}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:13px;white-space:nowrap}th,td{border-bottom:1px solid #d9e3dc;text-align:left;padding:9px 7px}th{background:#163932;color:white}.hash,code{font-family:monospace}code{overflow-wrap:anywhere}footer{border-top:1px solid #cfdbd3;margin-top:30px;padding-top:12px;font-size:12px}'+
  '@media(max-width:680px){body{padding:7px}main{padding:17px}h1{font-size:28px}.numbers{grid-template-columns:repeat(2,1fr)}}'+
  '@page{size:A4 landscape;margin:13mm}@media print{body,main{padding:0;background:white;max-width:none}.scroll{overflow:visible}th{color:#152e2b;background:white}thead{display:table-header-group}tr,footer,aside,.numbers{break-inside:avoid}h2{break-after:avoid}table{font-size:11px}td{padding:6px}}'+
  '</style></head><body><main><header><strong>Kinetic</strong> &nbsp; / &nbsp; QA &nbsp; · &nbsp; Policy '+escape(r.policy)+
  '<h1>Review report</h1><p>'+escape(scope)+' · '+escape(r.created)+'</p></header>'+
  '<p><strong>'+r.eligibleIds.length+' accepted camera or upload takes</strong> · '+r.rows.length+' total records · '+r.simulations.total+' simulations excluded from eligibility</p>'+
  (delivery==='accepted'?'<p>Only eligible records are included. Other batch positions and retry parents may be deliberately omitted.</p>':'')+
  (warning.length?'<aside>'+warning.map(w=>'<p>'+escape(w)+'</p>').join('')+'</aside>':'')+
  table(r.rows.filter(row=>!simulated(row)),r.recorded,'Camera and uploads')+
  table(r.rows.filter(simulated),r.simulations,'Simulations · excluded from release')+
  '<footer><p>Motion and review are separate decisions. Durations use the media clock. Missing positions can reflect skipped, failed, stopped, removed or unimported clips. The report checks stored evidence against local records. It does not certify physical accuracy or authenticate the operator.</p>'+
  '<p>Identifiers and checksums are abbreviated in the table. Keep the companion JSON for full values.</p><strong>Report SHA-256</strong> &nbsp; <code>'+escape(r.sha256)+'</code></footer></main></body></html>'
}
