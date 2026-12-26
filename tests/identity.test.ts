import {randomBytes,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import test from 'node:test'
import {Identity,IdentityError,type User} from '../server/identity.ts'

type Signed={token:string,user:User}
type Invite={code:string,expires:string}
const randomPassword=()=>randomBytes(24).toString('base64url')
const rejects=(status:number)=>(e:unknown)=>e instanceof IdentityError&&e.status===status
function fixture(t:{after(fn:()=>void):void}){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  let now=1_800_000_000_000
  const clock=()=>now
  const advance=(ms:number)=>{now+=ms}
  const auth=new Identity(db,clock)
  const credentials={name:'Station Owner',password:randomPassword()}
  const create=()=>auth.handle('setup',credentials,'') as Promise<Signed>
  const invite=(token:string,role:'operator'|'reviewer')=>auth.handle('invite',{role},token) as Promise<Invite>
  return {auth,db,invite,create,clock,advance,credentials}
}

test('bootstrap has one winner and returns a minimal owner profile',async t=>{
  const {auth,db,create,credentials}=fixture(t)
  assert.equal(auth.initialized(),false)
  assert.equal(auth.user(''),null)
  assert.throws(()=>auth.require('invalid'),rejects(401))
  const race=await Promise.allSettled([create(),create()])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  const lost=race.find(r=>r.status==='rejected')
  assert(lost&&rejects(409)(lost.reason))
  assert.equal(auth.initialized(),true)
  const signed=race.find(r=>r.status==='fulfilled')!.value
  assert.deepEqual(Object.keys(signed.user).sort(),['id','name','role'])
  assert.equal(signed.user.role,'owner')
  assert.deepEqual(auth.require(signed.token,'owner'),signed.user)
  assert.throws(()=>auth.require(signed.token,'operator'),rejects(403))
  await assert.rejects(create(),rejects(409))
  const row=db.prepare('SELECT salt,verifier FROM identity_users').get()!
  assert(row.salt instanceof Uint8Array&&row.salt.length===16)
  assert(row.verifier instanceof Uint8Array&&row.verifier.length===32)
  assert(!Buffer.from(row.verifier).equals(Buffer.from(credentials.password)))
  const session=db.prepare('SELECT digest FROM identity_sessions').get()!
  assert.match(String(session.digest),/^[0-9a-f]{64}$/)
  assert.notEqual(session.digest,signed.token)
})

test('logins normalize names, preserve password bytes and scope logout to one session',async t=>{
  const {auth,db,clock,create,credentials,advance}=fixture(t)
  const first=await create()
  const other=new Identity(db,clock)
  const second=await other.handle('login',{...credentials,name:'  Ｓtation    OWNER '},'') as Signed
  assert.deepEqual(second.user,first.user)
  assert.notEqual(first.token,second.token)
  assert.deepEqual(auth.user(second.token),first.user)
  const generic=(e:unknown)=>e instanceof IdentityError&&e.status===401&&e.message==='Name or password is incorrect.'
  await assert.rejects(auth.handle('login',{...credentials,password:credentials.password+' '},''),generic)
  await assert.rejects(auth.handle('login',{...credentials,name:'Missing User'},''),generic)
  assert.deepEqual(await auth.handle('logout',{},first.token),{ok:true})
  assert.equal(other.user(first.token),null)
  assert.deepEqual(await auth.handle('logout',{},first.token),{ok:true})
  advance(12*3600*1000-1)
  assert.deepEqual(auth.require(second.token),second.user)
  advance(1)
  assert.equal(auth.user(second.token),null)
  await assert.rejects(auth.handle('members',{},second.token),rejects(401))
})

test('a role-bound code can enroll only once, even with two concurrent claims',async t=>{
  const {auth,db,create,invite,clock}=fixture(t)
  const owner=await create()
  const {code,expires}=await invite(owner.token,'reviewer')
  assert.equal(Date.parse(expires),clock()+900000)
  const stored=db.prepare('SELECT digest FROM identity_invites').get()!
  assert.notEqual(stored.digest,code)
  assert.match(String(stored.digest),/^[0-9a-f]{64}$/)
  const join=(name:string)=>auth.handle('join',{name,password:randomPassword(),code:' '+code+' '},'') as Promise<Signed>
  await assert.rejects(auth.handle('join',{name:'Tester',password:randomPassword(),role:'owner',code},''),rejects(400))
  const race=await Promise.allSettled([join('Reviewer A'),join('Reviewer B')])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  const failed=race.find(r=>r.status==='rejected')
  assert(failed&&rejects(400)(failed.reason))
  const reviewer=race.find(r=>r.status==='fulfilled')!.value
  assert.equal(auth.require(reviewer.token,'reviewer','owner').role,'reviewer')
  await assert.rejects(join('Reviewer C'),rejects(400))
  await assert.rejects(auth.handle('invite',{role:'owner'},owner.token),rejects(400))
  await assert.rejects(auth.handle('members',{},reviewer.token),rejects(403))
  await assert.rejects(invite(reviewer.token,'operator'),rejects(403))
  await assert.rejects(auth.handle('revoke',{id:owner.user.id},reviewer.token),rejects(403))
  assert.equal(db.prepare('SELECT 1 FROM identity_invites').get(),undefined)
})

test('name conflict rolls back invite consumption and revocation disables every member session',async t=>{
  const {auth,db,create,invite,credentials}=fixture(t)
  const owner=await create()
  const {code}=await invite(owner.token,'operator')
  const login={name:'ऑपरेटर 01',password:credentials.password}
  await assert.rejects(auth.handle('join',{...login,name:'Station owner',code},''),rejects(409))
  const member=await auth.handle('join',{...login,code},'') as Signed
  assert.equal(member.user.role,'operator')
  const session=await auth.handle('login',login,'') as Signed
  assert.equal(db.prepare('SELECT count(DISTINCT verifier) AS n FROM identity_users').get()?.n,2)
  await assert.rejects(auth.handle('revoke',{id:owner.user.id},owner.token),rejects(403))
  await assert.rejects(auth.handle('revoke',{id:randomUUID()},owner.token),rejects(404))
  // A login already hashing the password must recheck account state before issuing a token.
  const pending=auth.handle('login',login,'')
  assert.deepEqual(await auth.handle('revoke',{id:member.user.id},owner.token),{ok:true})
  await assert.rejects(pending,rejects(401))
  assert.equal(auth.user(member.token),null)
  assert.equal(auth.user(session.token),null)
  await assert.rejects(auth.handle('login',login,''),rejects(401))
  assert.deepEqual(await auth.handle('members',{},owner.token),{
    members:[{...owner.user,revoked:false},{...member.user,revoked:true}]
  })
})

test('expired invitations fail before and during password work',async t=>{
  const {auth,create,invite,advance}=fixture(t)
  const {token}=await create()
  const {code}=await invite(token,'reviewer')
  const join=()=>auth.handle('join',{name:'Reviewer',code,password:randomPassword()},'')
  const ongoing=join()
  advance(900000)
  await assert.rejects(ongoing,rejects(400))
  await assert.rejects(join(),rejects(400))
  assert.deepEqual((await auth.handle('members',{},token) as {members:User[]}).members.length,1)
})

test('malformed bodies and credential errors produce client-safe responses',async t=>{
  const {auth,credentials}=fixture(t)
  await assert.rejects(auth.handle('login',null,''),rejects(401))
  await assert.rejects(auth.handle('join',null,''),rejects(400))
  await assert.rejects(auth.handle('setup',{...credentials,name:'x'},''),rejects(400))
  await assert.rejects(auth.handle('setup',{...credentials,password:' '.repeat(12)},''),rejects(400))
  await assert.rejects(auth.handle('setup',{...credentials,password:'a'.repeat(129)},''),rejects(400))
  await assert.rejects(auth.handle('setup',{...credentials,role:'owner'},''),rejects(400))
  await assert.rejects(auth.handle('members',{},''),rejects(401))
  await assert.rejects(auth.handle('revoke',{id:'bad'},''),rejects(401))
  await assert.rejects(auth.handle('unsupported',{},''),rejects(404))
  assert.equal(auth.initialized(),false)
})

test('abuse limits survive reconnection and release when the clock window ends',async t=>{
  const {auth,db,clock,advance,create,invite}=fixture(t)
  for(let n=0;n<24;n++)await assert.rejects(auth.handle('join',{},''),rejects(400))
  const second=new Identity(db,clock)
  await assert.rejects(second.handle('join',{},''),rejects(429))
  advance(60000)
  await assert.rejects(second.handle('join',{},''),rejects(400))
  const owner=await create()
  for(let n=0;n<12;n++)await invite(owner.token,'operator')
  await assert.rejects(invite(owner.token,'reviewer'),rejects(429))
  advance(900000)
  assert((await invite(owner.token,'reviewer')).code)
  const bad={name:'Station owner',password:randomPassword()}
  for(let n=0;n<6;n++)await assert.rejects(auth.handle('login',bad,''),rejects(401))
  await assert.rejects(second.handle('login',{...bad,name:'STATION OWNER'},''),rejects(429))
  advance(60000)
  await assert.rejects(second.handle('login',bad,''),rejects(401))
})

test('an unavailable database does not leak SQLite details',async()=>{
  const db=new DatabaseSync(':memory:')
  const auth=new Identity(db)
  db.close()
  await assert.rejects(auth.handle('setup',{},''),e=>e instanceof IdentityError&&e.status===503&&!e.message.includes('sqlite'))
})
