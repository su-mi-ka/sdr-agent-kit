// 2026-12-25: the receipt belongs to the local adventure. Only its record crosses the bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import * as fs from 'node:fs/promises';
import {once} from 'node:events';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {McpClient} from '../tools/mcp-client.mjs';

test('bridge the exact adventure record, refuse mismatches', async t=>{
 const root=await fs.mkdtemp(join(tmpdir(),'sdr-test-bridge-'));
 const tokenFile=join(root,'town'),keyFile=join(root,'hub');
 await fs.writeFile(tokenFile,'town-fixture');await fs.writeFile(keyFile,'sdrq_hub-fixture');
 const quest_id='trial-bank-p1-quiet-day',attempt_id='journey-'+'a'.repeat(32);
 const record={schema:'sdr-quest-record-1',quest_id,quest_version:1,quest_sha256:'a'.repeat(64),seed:123,actions:[{kind:'tick',count:80}],final_state_sha256:'e'.repeat(64)};
 const uploads=[];
 const server=createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.method==='GET'){
    assert.equal(req.url.split('?')[0],'/v1/adventure/attempts/'+attempt_id+'/record');
    assert.equal(req.headers['x-agent-key'],undefined);
    res.end(JSON.stringify(record));return;
  }
  assert.equal(req.headers.authorization,undefined);
  let json=''; for await(const piece of req)json+=piece;uploads.push(JSON.parse(json));res.end('{}');
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const client=new McpClient({base,run:'run-abc',tokenFile,env:{...process.env,SDR_HUB_URL:base,SDR_HUB_KEY_FILE:keyFile}});
 t.after(async()=>{await client.close();server.close();await fs.rm(root,{recursive:true,force:true})});
 await client.initialize();
 const request_id='bridge-0001';
 assert.equal((await client.call('sdr_quest_submit',{quest_id,attempt_id,request_id})).isError,false);
 assert.equal((await client.call('sdr_quest_submit',{quest_id:'another',attempt_id,request_id:'bridge-0002'})).isError,true);
 assert.deepEqual(uploads,[{record,request_id}]);
});
