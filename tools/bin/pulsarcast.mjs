#!/usr/bin/env node
/** PulsarCast CLI and newline-delimited stdio MCP bridge. Node >=20; no dependencies. */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import readline from 'node:readline';
import {createInterface} from 'node:readline/promises';

const CLI_VERSION=JSON.parse(await fs.readFile(new URL('../package.json',import.meta.url),'utf8')).version;

const DEFAULT_API='https://api.pulsarcast.com';
const base=(process.env.PULSARCAST_API_URL || DEFAULT_API).replace(/\/$/,'');
const api=new URL(base);
if (api.username || api.password || api.search || api.hash || api.pathname!=='/' || (api.protocol!=='https:' && !(api.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(api.hostname)))) throw new Error('API URL must be an HTTPS origin (HTTP allowed only on loopback)');
const state=path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(),'.local/state'),'pulsarcast');
const credentials=path.join(state,'credentials.json');
const pending=path.join(state,'login.json');
const out=x=>process.stdout.write(JSON.stringify(x,null,2)+'\n');
async function save(file,value) {
  await fs.mkdir(state,{recursive:true,mode:0o700});
  const stat=await fs.lstat(state);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (process.getuid && stat.uid!==process.getuid())) throw new Error('Credential directory must be owned by this user and cannot be a symlink');
  await fs.chmod(state,0o700);
  const temp=file+'.'+crypto.randomUUID();
  try {await fs.writeFile(temp,JSON.stringify(value)+'\n',{mode:0o600,flag:'wx'});await fs.rename(temp,file);} finally {await fs.rm(temp,{force:true});}
}
async function load(file) {
  try {return JSON.parse(await fs.readFile(file,'utf8'));} catch(e) {if(e.code==='ENOENT') return null;throw new Error('Cannot read local PulsarCast credentials');}
}
async function key() {
  if(process.env.PULSARCAST_API_KEY) return process.env.PULSARCAST_API_KEY;
  const c=await load(credentials);
  if(!c || c.base!==base) throw new Error('Run pulsarcast login for this API origin first');
  if(c.expires_at<Date.now()) throw new Error('Connection expired; run pulsarcast login');
  return c.access_token;
}
async function request(endpoint,{body,authenticated=true,headers={},signal,method}={}) {
  const response=await fetch(base+endpoint,{method:method || (body===undefined?'GET':'POST'),redirect:'error',
    headers:{...(authenticated?{Authorization:'Bearer '+await key()}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},
    body:body===undefined?undefined:JSON.stringify(body),signal:signal || AbortSignal.timeout(30000)});
  const raw=await response.text();
  let value;
  try {value=raw?JSON.parse(raw):null;} catch {throw new Error('PulsarCast returned an invalid response (HTTP '+response.status+')');}
  if(!response.ok) {
    const e=new Error(typeof value?.detail==='string'?value.detail:'PulsarCast HTTP '+response.status);
    e.rpc=value?.jsonrpc==='2.0'?value:null;e.status=response.status;throw e;
  }
  return value;
}
function flags(args) {
  const f={};
  for(let i=0;i<args.length;i++) {
    if(!/^--[a-z][a-z0-9-]*$/.test(args[i])) throw new Error('Expected --flag value; use --arguments for raw JSON');
    const k=args[i].slice(2).replaceAll('-','_');
    f[k]=args[i+1] && !args[i+1].startsWith('--')?args[++i]:true;
  }
  return f;
}
async function login(f) {
  for(const name of Object.keys(f)) {
    if(!['email','write','history','request_code','code_stdin'].includes(name))throw new Error('Unknown login option '+name);
    if(name!=='email') {
      if(![true,'true','false'].includes(f[name]))throw new Error(name+' must be true or false');
      f[name]=f[name]===true || f[name]==='true';
    }
  }
  let p=await load(pending);
  if(f.email) {
    if(typeof f.email!=='string') throw new Error('--email requires an address');
    const scopes=['library:read',...(f.write?['library:write']:[]),...(f.history?['history:read']:[])];
    p={...await request('/automation/connect/request',{body:{email:f.email,scopes},authenticated:false}),base,email:f.email};
    await save(pending,p);
    if(f.request_code) {out({code_sent:true,email:p.email,scopes:p.scopes,next:'pulsarcast login --code-stdin'});return;}
  }
  if(!p || p.base!==base) throw new Error('Start with pulsarcast login --email you@example.com');
  let code;
  if(f.code_stdin) {
    code=await new Promise(resolve=>{let b='';process.stdin.setEncoding('utf8');process.stdin.on('data',s=>{b+=s;if(b.length>128)process.stdin.destroy(new Error('Code input too long'));});process.stdin.on('end',()=>resolve(b.trim()));});
  } else {
    if(!process.stdin.isTTY) throw new Error('Use --request-code then --code-stdin, or run login in a terminal');
    const rl=createInterface({input:process.stdin,output:process.stderr});
    try {code=(await rl.question('Código de PulsarCast recibido por correo: ')).trim();} finally {rl.close();}
  }
  if(!/^\d{6}$/.test(code)) throw new Error('A six-digit code is required');
  const result=await request('/automation/connect/verify',{body:{request_id:p.request_id,code},authenticated:false});
  await save(credentials,{base,access_token:result.access_token,expires_at:Date.now()+result.expires_in*1000});
  await fs.rm(pending,{force:true});
  out({connected:true,email:result.email,scopes:result.scope.split(' '),expires_in:result.expires_in});
}
function encodedHeader(s) {return /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(s) && !(s.startsWith('=?base64?')&&s.endsWith('?='))?s:'=?base64?'+Buffer.from(s).toString('base64')+'?=';}
async function bridge() {
  await key();
  const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  const active=new Map();let legacy='2025-03-26';
  for await (const line of input) {
    if(!line.trim())continue;
    if(Buffer.byteLength(line)>524288) {process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Request too large'}})+'\n');continue;}
    let message;
    try{message=JSON.parse(line);}catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})+'\n');continue;}
    if(!message || Array.isArray(message) || message.jsonrpc!=='2.0' || typeof message.method!=='string') {process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid request'}})+'\n');continue;}
    if(message.method==='notifications/cancelled') {active.get(message.params?.requestId)?.abort();continue;}
    if(message.method==='initialize') legacy=message.params?.protocolVersion || legacy;
    const version=message.params?._meta?.['io.modelcontextprotocol/protocolVersion'] || legacy;
    const headers={'Accept':'application/json, text/event-stream','MCP-Protocol-Version':version};
    if(message.params?._meta?.['io.modelcontextprotocol/protocolVersion']) {
      headers['Mcp-Method']=encodedHeader(message.method);
      if(['tools/call','prompts/get','resources/read'].includes(message.method))headers['Mcp-Name']=encodedHeader(message.params?.name || message.params?.uri || '');
    }
    const control=new AbortController();if('id' in message)active.set(message.id,control);
    const timer=setTimeout(()=>control.abort(),30000);
    // Each request has its own HTTP response; unrelated calls can proceed concurrently.
    void request('/automation/mcp',{body:message,headers,signal:control.signal}).then(response=>{
      if(message.method==='initialize' && response?.result?.protocolVersion)legacy=response.result.protocolVersion;
      if('id' in message && response)process.stdout.write(JSON.stringify(response)+'\n');
    }).catch(e=>{
      if('id' in message)process.stdout.write(JSON.stringify(e.rpc || {jsonrpc:'2.0',id:message.id,error:{code:-32000,message:e.status===401?'PulsarCast connection expired; run pulsarcast login':e.message}})+'\n');
    }).finally(()=>{clearTimeout(timer);active.delete(message.id);});
  }
}
const aliases={
  'profile':'get_profile','podcasts list':'list_podcasts','podcasts search':'search_podcasts','podcasts follow':'follow_podcast','podcasts unfollow':'unfollow_podcast',
  'episodes list':'list_episodes','episodes pending':'pending_episodes','episodes update':'update_episode','lists list':'list_lists','lists create':'create_list',
  'lists get':'get_list','lists update':'update_list','lists delete':'delete_list','queue create':'create_queue','queue update':'update_queue','history':'list_history','stats':'listening_stats',
  'connections list':'list_connections','connections revoke':'revoke_connection'};
async function main(args) {
  const command=args.shift();
  if(!command || ['help','--help','-h'].includes(command)) {process.stdout.write(`PulsarCast CLI ${CLI_VERSION}\n\nlogin --email ADDRESS [--write] [--history] [--request-code]\nlogin --code-stdin       Complete a pending login; reads six digits from stdin\nstatus | logout | tools | mcp\ncall TOOL --arguments JSON\n${Object.keys(aliases).join(' | ')}\n\nTool flags use --snake-case (hyphens also accepted). Arrays use JSON.\nWrites generate a request_id unless supplied; reuse it and the same arguments on retry.\nAPI: ${base}\n`);return;}
  if(['version','--version','-v'].includes(command)){process.stdout.write(CLI_VERSION+'\n');return;}
  if(command==='mcp'){await bridge();return;}
  if(command==='login'){await login(flags(args));return;}
  if(command==='status'){out(await request('/automation/v1/call/get_profile',{body:{}}));return;}
  if(command==='logout'){
    await request('/automation/connect/revoke',{body:{}});
    if(!process.env.PULSARCAST_API_KEY)await fs.rm(credentials,{force:true});
    out({revoked:true});return;
  }
  const available=(await request('/automation/v1/tools')).tools;
  if(command==='tools'){out(available);return;}
  let op;
  if(command==='call')op=args.shift();
  else {const two=command+' '+args[0];op=aliases[two];if(op)args.shift();else op=aliases[command];}
  const t=available.find(x=>x.name===op);
  if(!t)throw new Error('Unknown command; run pulsarcast help or pulsarcast tools');
  const f=flags(args);let a={};
  if(f.arguments) {if(Object.keys(f).length!==1)throw new Error('--arguments cannot be combined with tool flags');a=JSON.parse(f.arguments);}
  else for(const [k,v] of Object.entries(f)){
    const schema=t.inputSchema.properties[k];if(!schema)throw new Error('Unknown argument '+k);
    if(schema.type==='boolean'){if(![true,'true','false'].includes(v))throw new Error(k+' must be true or false');a[k]=v===true || v==='true';}
    else if(schema.type==='integer'){if(typeof v!=='string'||!/^\d+$/.test(v))throw new Error(k+' must be an integer');a[k]=Number(v);}
    else if(schema.type==='array')a[k]=JSON.parse(v);
    else {if(typeof v!=='string')throw new Error(k+' needs a value');a[k]=v;}
  }
  if(!a || Array.isArray(a) || typeof a!=='object')throw new Error('Arguments must be an object');
  if(!t.annotations.readOnlyHint && !a.request_id)a.request_id=crypto.randomUUID();
  try{out(await request('/automation/v1/call/'+op,{body:a}));}
  catch(e){if(!t.annotations.readOnlyHint)process.stderr.write('For a safe retry reuse request_id: '+a.request_id+' and the same arguments.\n');throw e;}
}
main(process.argv.slice(2)).catch(e=>{process.stderr.write('PulsarCast: '+e.message+'\n');process.exitCode=1;});
