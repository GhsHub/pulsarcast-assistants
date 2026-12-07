import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../bin/pulsarcast.mjs',import.meta.url));
function run(args,env,input='') {return new Promise((resolve,reject)=>{
 const p=spawn(process.execPath,[cli,...args],{env:{...process.env,...env}});let stdout='',stderr='';
 p.stdout.on('data',x=>stdout+=x);p.stderr.on('data',x=>stderr+=x);p.on('error',reject);p.on('close',code=>resolve({code,stdout,stderr}));p.stdin.end(input);
});}
test('CLI login, restricted credential file, typed writes, idempotency and logout',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'pulsarcast-cli-test-'));let writes=[],revoked=false;
 const token='pc_test-secret-never-print';
 const tools=[{name:'create_list',annotations:{readOnlyHint:false},inputSchema:{properties:{name:{type:'string'},podcast_ids:{type:'array'}}}}];
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const data of req)raw+=data;const body=raw?JSON.parse(raw):{};
  res.setHeader('Content-Type','application/json');
  if(req.url==='/automation/connect/request'){assert.deepEqual(body.scopes,['library:read','library:write','history:read']);res.end(JSON.stringify({request_id:'opaque-flow',scopes:body.scopes}));}
  else if(req.url==='/automation/connect/verify'){assert.equal(body.code,'123456');res.end(JSON.stringify({access_token:token,email:'test@example.com',scope:'library:read library:write history:read',expires_in:3600}));}
  else {
   assert.equal(req.headers.authorization,'Bearer '+token);
   if(req.url==='/automation/v1/tools')res.end(JSON.stringify({tools}));
   else if(req.url==='/automation/v1/call/create_list'){writes.push(body);res.end(JSON.stringify({id:'list_x',request_id:body.request_id}));}
   else if(req.url==='/automation/connect/revoke'){revoked=true;res.end('{}');}
   else res.end(JSON.stringify({email:'test@example.com'}));
  }
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const env={XDG_STATE_HOME:root,PULSARCAST_API_URL:'http://127.0.0.1:'+server.address().port,PULSARCAST_API_KEY:''};
 try {
  let r=await run(['login','--email','test@example.com','--write','--history','--request-code'],env);assert.equal(r.code,0,r.stderr);assert.ok(!r.stdout.includes(token));
  r=await run(['login','--code-stdin'],env,'123456\n');assert.equal(r.code,0,r.stderr);assert.ok(!r.stdout.includes(token));
  assert.equal((await fs.stat(path.join(root,'pulsarcast/credentials.json'))).mode&0o777,0o600);
  assert.equal((await fs.stat(path.join(root,'pulsarcast'))).mode&0o777,0o700);
  r=await run(['lists','create','--name','Trip','--podcast-ids','["pod_1"]'],env);assert.equal(r.code,0,r.stderr);assert.deepEqual(writes[0].podcast_ids,['pod_1']);assert.ok(writes[0].request_id.length>8);
  r=await run(['lists','create','--name','Trip','--unknown','x'],env);assert.equal(r.code,1);assert.equal(writes.length,1);
  r=await run(['logout'],env);assert.equal(r.code,0,r.stderr);assert.equal(revoked,true);await assert.rejects(fs.stat(path.join(root,'pulsarcast/credentials.json')));
 } finally {await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true});}
});
test('CLI refuses remote HTTP and redirects carrying credentials',async()=>{
 const r=await run(['help'],{PULSARCAST_API_URL:'http://evil.example'});assert.equal(r.code,1);
 let hits=0;const server=http.createServer((req,res)=>{hits++;res.writeHead(302,{Location:'http://127.0.0.1:1/steal'});res.end();});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try {const r=await run(['status'],{PULSARCAST_API_URL:'http://127.0.0.1:'+server.address().port,PULSARCAST_API_KEY:'pc_fake'});assert.equal(r.code,1);assert.equal(hits,1);assert.ok(!r.stderr.includes('pc_fake'));}finally{await new Promise(r=>server.close(r));}
});
