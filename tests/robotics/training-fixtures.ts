import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fieldData} from '../../src/field.ts'
import {attach} from '../../src/mining.ts'
import {fromField,decide} from '../../src/desk.ts'
import {exportSplit} from '../../src/training.ts'

// Temporary test cases only. No decisions in the product or distributed archives.
for(const [key,episode] of [['so101',27],['ur5',16]] as const){
 const raw=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(raw.toString('utf8')),key)
 await attach(d,new Uint8Array(raw).buffer,key)
 const data=decide(fromField(d,episode),'keep',true)
 const bytes=exportSplit(data,{pending:false,trim:true,semantic:true,windows:{history:8,horizon:64}})
 writeFileSync(join(process.argv[2],key+'-fixture.zip'),bytes)
}
