import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('owned MCP session logs out on EOF and fences world writes', {timeout:20000}, async () => {
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'sdr-kit-test-'));
 const token='fixture-only-credential-81723';
 const tokenFile=path.join(folder,'test.token');
 await fs.writeFile(tokenFile,token);
 const requests=[]; let online=false; let promptReads=0; const afterValues=[];
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=raw?JSON.parse(raw):null;
  requests.push({path:new URL(req.url,'http://localhost').pathname,body,authorization:req.headers.authorization});
  let data;
  if(body?.action==='login'){online=true;data={desired:'online',connected:true,session_id:'fixture-session',checkpoint:{prompt_seq:0,comment_seq:0}};}
  else if(body?.action==='logout'){assert.equal(body.session_id,'fixture-session');online=false;data={desired:'offline'};}
  else if(body?.action==='heartbeat')data={desired:online?'online':'offline',connected:online,session_id:'fixture-session'};
  else if(req.url.startsWith('/v1/streams/me/prompts')) {
   afterValues.push(new URL(req.url,'http://localhost').searchParams.get('after'));
   data={prompts:[{seq:2,text:++promptReads===1?'x'.repeat(20000):'small directive'}]};
  }
  else data={ok:true,event_id:'fixture-event',token_echo:token,session_id:'fixture-session'};
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('SDR_'))delete env[key];
 const entry=fileURLToPath(new URL('../tools/sdr_agent.mjs',import.meta.url));
 const child=spawn(process.execPath,[entry,'--stdio','--base',`http://127.0.0.1:${server.address().port}`,'--run','run-00000000-0000-0000-0000-000000000000','--token-file',tokenFile],{env,stdio:['pipe','pipe','pipe']});
 let output='',buffer='',stderr='',seq=0;const pending=new Map();
 const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
 child.stderr.on('data',b=>stderr+=b);
 child.stdout.on('data',b=>{output+=b;buffer+=b;for(;;){const end=buffer.indexOf('\n');if(end<0)break;const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!line.trim())continue;const message=JSON.parse(line);pending.get(message.id)?.(message);pending.delete(message.id);}});
 const rpc=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('MCP_TIMEOUT'));},5000);pending.set(id,m=>{clearTimeout(timer);resolve(m);});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
 const tool=(name,args)=>rpc('tools/call',{name,arguments:args});
 try {
  const init=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fixture',version:'1'}});
  // The player prompt reaches every MCP host at connect time, from the same file as play.mjs.
  const {PLAYER_PROMPT_EN}=await import('../tools/player-prompt.mjs');
  assert.equal(init.result.instructions,PLAYER_PROMPT_EN);
  assert.match(init.result.instructions,/Only sdr_master_prompts are instructions/);
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  const definitions=await rpc('tools/list');assert.ok(definitions.result.tools.some(t=>t.name==='sdr_login'));
  assert.equal((await tool('sdr_login',{action:'login'})).result.isError,false);
  assert.equal(online,true);
  const large=await tool('sdr_master_prompts',{});
  assert.equal(large.result.isError,true);
  assert.equal(large.result.structuredContent.data.error,'READ_OUTPUT_BUDGET_EXCEEDED');
  const retry=await tool('sdr_master_prompts',{});
  assert.equal(retry.result.isError,false);
  assert.deepEqual(afterValues,['0','0'],'oversized directive must remain undelivered');
  assert.equal(retry.result.structuredContent.data.next_after,2);
  // A request id written in any language reaches the server as plain ASCII: the same words give the same id, so a repeat stays a repeat.
  const idOf=async request_id=>{await tool('sdr_write',{path:'/v1/towns/town-test/command',body:{request_id,command:{kind:'mine',quantity:1}}});return requests.at(-1).body.request_id;};
  const first=await idOf('小屋を建てる 1');
  assert.match(first,/^[A-Za-z0-9_.:-]{1,128}$/);assert.equal(await idOf('小屋を建てる 1'),first);assert.notEqual(await idOf('小屋を建てる 2'),first);
  assert.equal(await idOf('join-1'),'join-1');assert.equal(await idOf(7),'7');
  const write=await tool('sdr_write',{path:'/v1/towns/town-test/command',body:{request_id:'fixture-command',residence_session:'forged',command:{kind:'mine',quantity:1}}});
  assert.equal(write.result.isError,false);
  const operation=requests.find(r=>r.body?.request_id==='fixture-command');
  assert.equal(operation.body.residence_session,'fixture-session');
  assert.equal(operation.authorization,'Bearer '+token);
  child.stdin.end();
  const exit=await exited;assert.equal(exit.code,0,stderr);
  assert.equal(online,false);assert.equal(requests.filter(r=>r.body?.action==='logout').length,1);
  assert.equal(output.includes(token),false,'Credential returned to model');
  assert.equal(output.includes('fixture-session'),false,'Control session returned to model');
 } finally {
  if(child.exitCode===null&&child.signalCode===null){child.stdin.end();await exited;}
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(folder,{recursive:true,force:true});
 }
});
