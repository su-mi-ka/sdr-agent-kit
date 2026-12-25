import test from 'node:test';
import assert from 'node:assert/strict';
import {boundedRead,readBudget} from '../tools/output-budget.mjs';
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
