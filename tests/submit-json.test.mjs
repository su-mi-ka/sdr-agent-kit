// 2026-12-25 任意ランタイムの標準出力をJSONとして扱う。評価・実行しない。
import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import * as fs from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

test('submit JSON from stdin, reject invalid input before posting',async t=>{
 const dir=await fs.mkdtemp(join(tmpdir(),'sdr-submit-'));
 const key='sdrq_test_only_12345';
 const file=join(dir,'member.key');await fs.writeFile(file,key);
 const requests=[];
 const server=http.createServer(async(req,res)=>{
   let data='';for await(const b of req)data+=b;
   requests.push({data:JSON.parse(data),url:req.url,auth:req.headers['x-agent-key']});
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({echo:key,accepted:true}));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{server.close();await fs.rm(dir,{recursive:true,force:true})});
 async function run(mode,data){
   const child=spawn(process.execPath,[fileURLToPath(new URL('../tools/submit_json.mjs',import.meta.url)),'quiet-day',mode,'Python','result-7'],
    {env:{...process.env,SDR_HUB_URL:'http://127.0.0.1:'+server.address().port,SDR_HUB_KEY_FILE:file},windowsHide:true});
   const done=once(child,'close');
   let log='';for(const stream of [child.stdout,child.stderr])stream.on('data',b=>log+=b);
   child.stdin.end(data);
   const [code]=await done;
   assert.ok(!log.includes(key));return {code,log};
 }
 for(const mode of ['record','artifact','evidence']){
   const input={answer:'灯台'};
   const {code,log}=await run(mode,JSON.stringify(input));assert.equal(code,0,log);
   assert.ok(JSON.parse(log).accepted);
   assert.deepEqual(requests.at(-1),{data:{request_id:'result-7',language:'Python',[mode]:input},url:'/api/quests/quiet-day/submissions',auth:key});
 }
 for(const [mode,data] of [['program','{}'],['artifact','process.exit(0)'],['artifact','[]']])assert.notEqual((await run(mode,data)).code,0);
 assert.equal(requests.length,3);
});
