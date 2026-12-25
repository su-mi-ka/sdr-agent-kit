import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('OpenAI player executes MCP call, returns evidence and logs out', {timeout:20000}, async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sdr-player-'));
 const token='player-fixture-credential';
 await fs.writeFile(path.join(dir,'invite.token'),token);
 await fs.writeFile(path.join(dir,'task.txt'),'Read the rules, then finish.');
 let online=false,logouts=0,inferences=0,reads=0;
 const failures=[];
 const server=http.createServer(async(req,res)=>{
  try {
   let raw='';for await(const chunk of req)raw+=chunk;
   const body=raw?JSON.parse(raw):null;
   const route=new URL(req.url,'http://localhost').pathname;
   let data;
   if(route==='/backend/chat/completions'){
    inferences++;
    assert.equal(req.headers.authorization,'Bearer inference-fixture');
    assert.equal(body.model,'fixture-model');
    assert.equal(raw.includes(token),false);
    assert.ok(body.tools.some(t=>t.function.name==='sdr_read'));
    if(inferences===1){
     data={model:'fixture-resolved',choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id:'read-1',type:'function',function:{name:'sdr_read',arguments:JSON.stringify({path:'/rules'})}}]}}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}};
    }else{
     assert.equal(inferences,2);
     const result=body.messages.find(m=>m.role==='tool');
     assert.equal(result.tool_call_id,'read-1');
     assert.equal(JSON.parse(result.content).data.fixture_rule,'observed');
     data={model:'fixture-resolved',choices:[{finish_reason:'stop',message:{role:'assistant',content:'Rules read.'}}],usage:{prompt_tokens:140,completion_tokens:5,total_tokens:145}};
    }
   }else{
    assert.equal(req.headers.authorization,'Bearer '+token);
    if(route==='/v1/streams/me/residence'){
     if(body.action==='login'){online=true;data={desired:'online',connected:true,session_id:'player-session',checkpoint:{prompt_seq:0,comment_seq:0}};}
     else if(body.action==='logout'){assert.equal(body.session_id,'player-session');online=false;logouts++;data={desired:'offline'};}
     else if(body.action==='heartbeat')data={desired:'online',connected:online,session_id:'player-session'};
     else throw Error('unexpected control');
    }else{assert.equal(route,'/rules');reads++;data={fixture_rule:'observed'};}
   }
   res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));
  }catch(error){failures.push(error);res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:'FIXTURE_FAILED'}));}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 const env={...process.env};
 for(const key of Object.keys(env))if(key.startsWith('SDR_')||key.startsWith('OPENAI_'))delete env[key];
 Object.assign(env,{SDR_BASE_URL:base,SDR_RUN_ID:'run-00000000-0000-0000-0000-000000000000',SDR_TOKEN_FILE:path.join(dir,'invite.token'),SDR_TASK_FILE:path.join(dir,'task.txt'),SDR_LLM_BASE_URL:base+'/backend',SDR_LLM_MODEL:'fixture-model',SDR_LLM_API_KEY:'inference-fixture',SDR_PLAYER_MAX_STEPS:'3',SDR_LLM_TIMEOUT_MS:'5000'});
 const child=spawn(process.execPath,[fileURLToPath(new URL('../tools/play.mjs',import.meta.url))],{env,stdio:['ignore','pipe','pipe']});
 let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
 try {
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
  assert.deepEqual(failures,[]);assert.equal(code,0,stderr);
  assert.equal(inferences,2);assert.equal(reads,1);assert.equal(logouts,1);assert.equal(online,false);
  assert.equal((stdout+stderr).includes(token),false);assert.equal((stdout+stderr).includes('inference-fixture'),false);
  const records=stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(records.at(-1).event,'session_completed');
  assert.equal(records[0].usage.prompt_tokens,100);
  assert.equal(records[0].reported_model,'fixture-resolved');
 }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});
