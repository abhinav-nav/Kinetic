import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {unzipSync} from 'fflate'
import {temporaryStation} from './station.ts'
import {makeSequence} from '../../scripts/registration-scenes.ts'
import {pack,makeTake} from '../../src/archive.ts'
import {verifyTeam} from '../../scripts/verify-team.ts'

test('review, freeze, download at 390 px, replay ZIP and compare both individual files',async t=>{
 const {page,base,root,post,click}=await temporaryStation(t)
 const password=randomUUID()
 const {token}=await post('setup',{name:'Test owner',password})
 const {project}=await post('create',{name:'Temporary test lab'},token)
 // Generated frames exercise the uploaded-video path only inside this
 // disposable database. They never enter a real project or leave the test.
 const {input}=await makeSequence('Fixed mat',undefined,'Settled')
 const take=makeTake({...input,origin:'video',clock:{startUTC:new Date().toISOString(),width:640,height:360,sourceTime:0}})
 const {ids:[id]}=await post('submit',{projectId:project.id,bundle:await pack(take)},token)
 await page.goto(base+'/?station')
 await click('Workspace')
 await page.getByLabel('Member name').fill('Test owner')
 await page.getByLabel('Password').fill(password)
 await page.locator('form').getByRole('button',{name:'Sign in'}).click()
 await click('Inspect next take')
 await click('Claim review')
 await page.getByLabel(/Decision note/).fill('Generated for an isolated test run.')
 await click('Approve')
 await page.getByText('Accepted by Test owner',{exact:true}).waitFor()
 await click('Queue')
 await click(/^Releases/)
 await click('Freeze release')
 await click('Confirm local freeze')
 await click('Release ZIP')
 await click('Confirm and prepare ZIP')
 const link=page.getByRole('link',{name:'Download ZIP'})
 await link.waitFor()
 await page.setViewportSize({width:390,height:844})
 await page.getByText('Verify ZIP offline',{exact:true}).click()
 const sample=await page.locator('.kw-archive details code').innerText()
 const pins=sample.match(/--expect-sha256 ([0-9a-f]{64}) --zip-sha256 ([0-9a-f]{64})$/)
 assert(pins)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
 const [download]=await Promise.all([page.waitForEvent('download'),link.click()])
 const {releases:[release]}=await post('list',{projectId:project.id},token)
 assert.equal(download.suggestedFilename(),'kinetic-'+release.id+'.zip')
 assert.equal(pins[1],release.sha256)
 const localZip=resolve(root,'check.zip')
 await download.saveAs(localZip)
 // Pass only validated digest values as arguments. Never execute page text.
 const cli=spawnSync(process.execPath,['--import','tsx','scripts/verify-team.ts',localZip,
  '--expect-sha256',pins[1],'--zip-sha256',pins[2]],{encoding:'utf8',env:{PATH:process.env.PATH},timeout:30000})
 assert.equal(cli.status,0,cli.stderr)
 const fields=JSON.parse(cli.stdout)
 assert(fields.ok&&fields.zipPinned&&fields.manifestPinned&&fields.auditVerified)
 const files=unzipSync(readFileSync(localZip))
 const checked=['release.json','evidence/'+id+'.kinetic.json','audits/'+id+'.audit.json']
 assert.deepEqual(Object.keys(files),checked)
 for(const dir of ['evidence','audits'])mkdirSync(resolve(root,dir))
 for(const f of checked)writeFileSync(resolve(root,f),files[f])
 const result=await verifyTeam(resolve(root,'release.json'),resolve(root,'evidence'),resolve(root,'audits'),release.sha256)
 assert(result.ok&&result.auditVerified)
 await page.getByText('Individual files',{exact:true}).click()
 for(const [i,name] of ['Save evidence','Save audit'].entries()){
  const [part]=await Promise.all([page.waitForEvent('download'),click(name)])
  assert(Buffer.from(files[checked[i+1]]).equals(readFileSync(await part.path())))
 }
 await click('Sign out')
 await page.getByLabel('Member name').waitFor()
})
