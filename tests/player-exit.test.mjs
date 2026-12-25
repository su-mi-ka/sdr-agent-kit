import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

for(const mode of ['budget','provider_failure','step_limit']) {
 test(`player logs out on ${mode}`,{timeout:15000},async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sdr-exit-'));
  await fs.writeFile(path.join(dir,'token'),'fixture-token');
  await fs.writeFile(path.join(dir,'task'),'Read rules.');
  let logouts=0,calls=0;
  const server=http.createServer(async(req,res)=>{
   let raw='';for await(const part of req)raw+=part;
   const body=raw?JSON.parse(raw):{};
   let data={};
   if(req.url==='/v1/chat/completions') {
    calls++;
    if(mode==='provider_failure'){res.writeHead(503);res.end('{}');return;}
    data={choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id:'read',type:'function',function:{name:'sdr_read',arguments:'{"path":"/rules"}'}}]}}]};
   } else if(req.url.startsWith('/v1/streams/me/residence')) {
    if(body.action==='logout'){logouts++;data={desired:'offline'};}
    else data={desired:'online',connected:true,session_id:'fixture-session',checkpoint:{}};
   } else data={rules:'fixture'};
   res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('SDR_')&&!k.startsWith('OPENAI_')));
  Object.assign(env,{SDR_BASE_URL:base,SDR_RUN_ID:'run-00000000',SDR_TOKEN_FILE:path.join(dir,'token'),SDR_TASK_FILE:path.join(dir,'task'),SDR_LLM_BASE_URL:base+'/v1',SDR_LLM_MODEL:'fixture',SDR_PLAYER_MAX_STEPS:'1'});
  if(mode==='budget')env.SDR_LLM_MAX_INPUT_BYTES='10';
  const child=spawn(process.execPath,[fileURLToPath(new URL('../tools/play.mjs',import.meta.url))],{env,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',v=>output+=v);child.stderr.resume();
  try {
   const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
   assert.equal(logouts,1);
   assert.equal(code,mode==='budget'?0:1);
   assert.equal(calls,mode==='budget'?0:1);
   if(mode==='budget')assert.match(output,/session_budget_reached/);
  } finally {await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
 });
}
