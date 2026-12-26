import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pack,requireApprovalEvidence,unpack} from '../src/archive.ts'
import {localCommand,type Command,type Task} from '../src/domain.ts'
import {instructionConflict} from '../src/instruction.ts'
import fixture from '../src/fixture.json' with {type:'json'}
import history from '../public/language.json' with {type:'json'}

const target:Task={object:'red',bin:'blue'}
const cmd=(text:string,evidence?:string[],task:Task=target):Command=>({text,task,source:'Sarvam',evidence})
function allowed(...commands:Command[]){
  for(const input of commands) assert.equal(instructionConflict(input),null,input.text)
}
function held(...commands:Command[]){
  for(const input of commands) assert.ok(instructionConflict(input),input.text+' '+JSON.stringify(input.evidence))
}

test('the saved language cases preserve matching tasks and flag the two-transfer request',()=>{
  // The optional language benchmark can refresh its model outputs. Test
  // against the human labels even if a later model answers differently.
  let matches=0
  for (const row of history.rows) {
    if (row.expected) {
      allowed(cmd(row.text,undefined,row.expected as Task))
      matches++
    }
  }
  assert.ok(matches>=8)
  const multi=history.rows.find(row=>row.text==='Put red in blue and then green in gold.')
  assert.ok(multi)
  held(cmd(multi.text,undefined,target))
  allowed(fixture as Command,{...fixture,source:'Fixture',task:target})
})

test('a fresh archive checksum cannot resolve a changed instruction or quote',async()=>{
  const file=new URL('../scripts/robotics/example/synthetic-export.json',import.meta.url)
  const sample=await unpack(readFileSync(file,'utf8'))
  allowed(sample.command)
  const forged=[
    {...sample.command,text:'Move the green block into blue.'},
    {...sample.command,source:'Sarvam' as const,evidence:['red block','blue bin']},
  ]
  for(const command of forged){
    const reloaded=await unpack(await pack({...sample,command}))
    held(reloaded.command)
    assert.doesNotThrow(()=>requireApprovalEvidence(reloaded))
    assert.throws(()=>requireApprovalEvidence({...reloaded,review:'accepted',reviewedAt:sample.created}),
      /Instruction check failed/)
  }
})

test('explicit object and destination conflicts hold even when only one slot is recognized',()=>{
  held(...[
    'Move GREEN in blue.', 'Move green', 'Put the block in the golden bin.',
    'Move the red block to yellow.', 'हरा ब्लॉक नीले डिब्बे में रखो।',
    'लाल वाला पीले में रखो', 'move hara block to neele', '   ',
  ].map(text=>cmd(text)))
  for (const source of ['Local','Fixture','Sarvam'] as const)
    held({text:'Move green into gold',task:target,source})
  allowed(localCommand('Move red to blue'),cmd('pick red and place in blue'),
    cmd('Move green to yellow',['green','yellow'],{object:'green',bin:'gold'}))
})

test('single-transfer scope and explicit denials override even literal quotes',()=>{
  held(...[
    'Put red in blue and then green in gold.', 'लाल को नीले में रखो फिर हरा सुनहरे में रखो।',
    'red to blue, green to gold', 'red or green to blue', 'do not move red to blue',
    'red ko blue mein nahi rakho','लाल को नीले में न रखो','please don’t put red in blue',
  ].map(text=>cmd(text)))
  held(...[
    'not red, green to blue', 'red block nahi green to blue','green instead of red to blue',
    'red to gold rather than the blue bin','red to blue नहीं gold',
    'red to blue, sorry, gold', 'red to blue, I mean green',
  ].map(text=>cmd(text,['red','blue'])))
})

test('explicit replacements and natural slot order are preserved',()=>{
  allowed(...[
    'green nahi red to blue', 'not green, red to blue',
    'green ब्लॉक नहीं, red को blue में डालो', 'red to blue instead of gold',
    'red to gold, sorry, blue', 'green to blue, I mean red',
    'into blue put red', 'red to blue, not green',
  ].map(text=>cmd(text,['red','blue'])))
  allowed(cmd('हरा नहीं लाल नीले में डालो।',['लाल','नीले']),
    cmd('Green नहीं, red को blue में डालो।',['Green नहीं, red','blue']))
})

test('quoted phrases must be literal whole words in object and destination order',()=>{
  const text='Move the RED block into the blue bin.'
  allowed(cmd(text,[' red BLOCK ','Blue Bin']),cmd('hundred, then red to BLUE',['red','blue']))
  for(const pair of [
    ['green','blue'],['red','gold'],['red',''],[' ','blue'],['red'],['blue','red'],
    ['red','bin'],['block','blue'],['red cube','blue bin'],['red  block','blue'],['.*','blue'],
  ]) held(cmd(text,pair))
  for (const partial of ['hundred to blue','red to blueberry','red7 to blue','red to blue42',
    'red to blue\u0301','𐐀red to blue','red to blue𐐀']) held(cmd(partial,['red','blue']))
  held(cmd('लाल ब्लॉक नीले में रखो',['लाल','नील']),
    cmd('not green, red to blue',['green','blue']),
    cmd('red to blue instead of gold',['red','gold']))
})

test('unknown languages, optional provider metadata and absent quotes do not imply conflict',()=>{
  allowed(cmd('சிவப்பு கட்டையை நீல பெட்டியில் வை',['சிவப்பு','நீல']),
    cmd('লাল ব্লকটি নীল বাক্সে রাখুন'),cmd('rouge vers bleu',['rouge','bleu']),
    cmd('Place the red block in blue.',[]),
    {source:'Local',text:'synthetic-confidential',task:target},
    {source:'Sarvam',text:'private transcript',task:target,gloss:'private gloss',
      words:[{text:'private word',start:null,end:null}]})
  held(cmd('சிவப்பு கட்டையை நீல பெட்டியில் வை',['missing','நீல']))
})

test('the explicit Prism choice governs, with no invented confidence threshold',()=>{
  const base=cmd('Move the red block into blue.',['red','blue'])
  const result={ms:18,probabilities:{supported:0.38,contradicted:0.33,unclear:0.29}}
  allowed(base,{...base,check:{...result,choice:'supported'}})
  for (const choice of ['contradicted','unclear'] as const) {
    const reason=instructionConflict({...base,check:{...result,choice}})
    assert.ok(reason && !reason.includes(base.text))
  }
})
