import test from 'node:test';
import assert from 'node:assert/strict';
import {boundedRead,readBudget,textPart} from '../tools/output-budget.mjs';
import {inferenceConfig} from '../tools/openai-client.mjs';

test('large Unicode reads never become truncated evidence or cursor advances',()=>{
 const original={data:{observation:{checkpoint:'delta:secret'},prompts:[{text:'あ'.repeat(9000)}]},isError:false};
 const before=JSON.stringify(original);
 const result=boundedRead(original);
 assert.equal(result.isError,true);
 assert.equal(result.data.delivered,false);
 assert.equal(result.data.checkpoint_advanced,false);
 assert.equal(result.data.observation,undefined);
 assert.equal(JSON.stringify(original),before);
 assert.ok(Buffer.byteLength(JSON.stringify(result))<8192);
});
test('a long page of text comes in parts, and the parts are the whole page',()=>{
 const bytes=s=>Buffer.byteLength(JSON.stringify(s)),bare=s=>s.replace(/\n\n\(Part \d+ of \d+ of a long page\. [^\n]*\)$/,'');
 const page=Array.from({length:400},(_,i)=>i%7?`- 仕事 job-${i} @g6 "あと" ${i} 単位 \\ `+'部品'.repeat(i%23):'').join('\n');
 for(const limit of [512,2000,8192]){
  const first=boundedRead({data:page,isError:false},limit),count=Number(/\(Part 1 of (\d+) /.exec(first.data)[1]);
  assert.equal(first.isError,false);assert.match(first.data,/Next: the same read with query \{"part":2\}\.\)$/);
  const all=Array.from({length:count},(_,i)=>boundedRead({data:page,isError:false},limit,i+1).data);
  for(const part of all)assert.ok(bytes(part)<=limit,`${bytes(part)} > ${limit}`);
  assert.equal(all.map(bare).join('\n'),page);assert.match(all.at(-1),/This is the last part\.\)$/);
  assert.equal(boundedRead({data:page},limit,999).data,all.at(-1));assert.equal(boundedRead({data:page},limit,-5).data,all[0]);
 }
 for(const line of ['あ😀"'.repeat(2000),'😀'.repeat(900),'x'.repeat(5000)]){
  const cut=Array.from({length:Number(/of (\d+) of/.exec(textPart(line,1000))[1])},(_,k)=>textPart(line,1000,k+1));
  assert.ok(cut.length>1&&cut.every(x=>bytes(x)<=1000),'one very long line is cut too');assert.equal(cut.map(bare).join(''),line);
  assert.ok(cut.map(bare).every(x=>!/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(x)),'no character is cut in half');
 }
 const small={data:'短い頁',isError:false};assert.equal(boundedRead(small,8192,2),small);
});
test('small reads and errors preserve their exact evidence',()=>{
 for(const isError of [true,false]){
  const result={data:{value:17},isError};assert.equal(boundedRead(result),result);
 }
 assert.throws(()=>readBudget({SDR_MAX_READ_BYTES:'NaN'}));
});
test('configured byte limit cannot silently override the context allowance',()=>{
 const config=inferenceConfig({SDR_LLM_BASE_URL:'http://localhost/v1',SDR_LLM_MODEL:'test',SDR_LLM_MAX_INPUT_BYTES:'99999999'});
 assert.equal(config.inputBytes,config.contextTokens-config.outputTokens-config.reserveTokens);
});
