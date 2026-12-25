import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
if(existsSync('.env'))process.loadEnvFile('.env')
const key=process.env.SARVAM_API_KEY
const files=execFileSync('git',['ls-files','-z']).toString().split('\0').filter(Boolean)
const pub=readdirSync('dist',{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>join(f.parentPath,f.name))
for(const file of files.concat(pub)){
 if(/(^|\/)\.env($|\.(?!example$))|\.runtime\/|\.(kinetic|interrupted)\.json$|\.pem$/.test(file))throw Error('Private path in release '+file)
 const data=readFileSync(file)
 if(key&&data.includes(key))throw Error('Sensitive content in '+file)
}
console.log('Checked',files.length,'tracked files and',pub.length,'assets against private paths and the configured key.')
