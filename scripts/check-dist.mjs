import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {join,relative,sep} from 'node:path'
import {staticAsset} from '../server/static.ts'
import {execFileSync} from 'node:child_process'
if(existsSync('.env'))process.loadEnvFile('.env')
const key=process.env.SARVAM_API_KEY
const tree=dir=>readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>join(f.parentPath,f.name))
const checkout=existsSync('.git')
const files=checkout?execFileSync('git',['ls-files','-z']).toString().split('\0').filter(Boolean):
 ['.env.example','.gitignore','README.md','Start Kinetic.command','index.html','package.json','package-lock.json','tsconfig.json',
  ...['deploy','docs','public','scripts','server','src','tests'].flatMap(tree)]
const pub=tree('dist')
for(const file of pub){
 const url='/'+relative('dist',file).split(sep).join('/')
 if(!staticAsset(url))throw Error('Local server cannot serve '+url)
}
for(const file of files.concat(pub)){
 if(/\.(?:sqlite|db)(?:-\w+)?$|(?:^|\/|\.)release\.json$|\.audit\.json$|(?:^|\/)kinetic-[^/]*\.zip$/i.test(file))throw Error('Workspace data in release '+file)
 if(/(^|\/)\.env($|\.(?!example$))|\.runtime\/|\.(kinetic|interrupted|qa-check)\.json$|\.kinetic\.zip$|\.qa\.(json|html)$|\.pem$/.test(file))throw Error('Private path in release '+file)
 const data=readFileSync(file)
 if(key&&data.includes(key))throw Error('Sensitive content in '+file)
}
console.log('Checked',files.length,checkout?'tracked files and':'source files and',pub.length,'routable assets against private paths and the configured key.')
