// No SDR login or world writes. Tests the configured inference endpoint.
import {inferenceConfig,complete} from './openai-client.mjs';
import crypto from 'node:crypto';

const tools=[{type:'function',function:{name:'probe_echo',description:'Return a test value from the tool.',parameters:{type:'object',properties:{value:{type:'string'}},required:['value'],additionalProperties:false}}}];
try {
 const config=inferenceConfig();
 const messages=[{role:'system',content:'This is an interoperability test. First call probe_echo with value hello exactly once. After receiving its tool result, return only its confirmation string, without more tools.'},{role:'user',content:'Run the tool interoperability test now.'}];
 const first=await complete(config,messages,tools);
 if(first.calls.length!==1 || first.calls[0].name!=='probe_echo' || first.calls[0].arguments.value!=='hello') throw Error('PROBE_TOOL_CALL_NOT_OBSERVED');
 const confirmation=crypto.randomUUID();
 messages.push(first.message,{role:'tool',tool_call_id:first.calls[0].id,content:JSON.stringify({confirmation})});
 const second=await complete(config,messages,tools);
 if(second.calls.length || !second.message.content?.includes(confirmation)) throw Error('PROBE_TOOL_RESULT_NOT_USED');
 console.log(JSON.stringify({passed:true,first:first.metrics,second:second.metrics}));
} catch(error) {
 console.log(JSON.stringify({passed:false,error:/^[A-Z][A-Z0-9_]*$/.test(error.message)?error.message:'PROBE_FAILED'}));
 process.exitCode=1;
}
