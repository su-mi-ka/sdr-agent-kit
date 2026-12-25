import test from 'node:test';
import assert from 'node:assert/strict';
import {inferenceConfig, complete} from '../tools/openai-client.mjs';

const config = () => inferenceConfig({SDR_LLM_BASE_URL:'http://127.0.0.1:1/v1',SDR_LLM_MODEL:'fixture'});
const tool = {type:'function',function:{name:'probe',parameters:{type:'object',properties:{}}}};
const response = message => ({ok:true,json:async()=>({model:'fixture-resolved',choices:[{finish_reason:'stop',message}]})});

test('oversized Japanese input is rejected before network access', async()=>{
 let requests=0; const c=config();
 await assert.rejects(complete(c,[{role:'user',content:'あ'.repeat(c.inputBytes)}],[tool],{fetchImpl:async()=>{requests++;throw Error('NETWORK');}}),/INPUT_BYTE_BUDGET_EXCEEDED/);
 assert.equal(requests,0);
});

test('tool definitions count toward the input budget',async()=>{
 let requests=0; const c=config();
 await assert.rejects(complete(c,[{role:'user',content:'test'}],[{...tool,function:{...tool.function,description:'x'.repeat(c.inputBytes)}}],{fetchImpl:async()=>{requests++;throw Error('NETWORK');}}),/INPUT_BYTE_BUDGET_EXCEEDED/);
 assert.equal(requests,0);
});

test('model tokenizer overflow is rejected before network access',async()=>{
 let requests=0; const c=config();
 await assert.rejects(complete(c,[],[],{countTokens:async()=>c.contextTokens,fetchImpl:async()=>{requests++;throw Error('NETWORK');}}),/INPUT_TOKEN_BUDGET_EXCEEDED/);
 assert.equal(requests,0);
});

test('unknown function and malformed arguments are rejected',async()=>{
 for(const [name,args,expected] of [['unknown','{}',/LLM_INVALID_TOOL_CALL/],['probe','{',/LLM_INVALID_TOOL_ARGUMENTS/],['probe','[]',/LLM_INVALID_TOOL_ARGUMENTS/]]){
  await assert.rejects(complete(config(),[],[tool],{fetchImpl:async()=>response({role:'assistant',content:null,tool_calls:[{id:'one',type:'function',function:{name,arguments:args}}]})}),expected);
 }
});

test('missing usage stays unknown and resolved model stays distinct',async()=>{
 const result=await complete(config(),[],[],{fetchImpl:async()=>response({role:'assistant',content:'OK'})});
 assert.equal(result.metrics.requested_model,'fixture');
 assert.equal(result.metrics.reported_model,'fixture-resolved');
 assert.equal(result.metrics.usage.prompt_tokens,null);
 assert.equal(result.metrics.measured_input_tokens,null);
});
