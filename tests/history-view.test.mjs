import test from 'node:test';
import assert from 'node:assert/strict';
import {historyView} from '../tools/history-view.mjs';
const pair=(id,name,data)=>[{role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name,arguments:'{}'}}]},{role:'tool',tool_call_id:id,content:JSON.stringify({data,isError:false})}];

test('exact duplicate observations shrink without changing source history',()=>{
 const data={observation:{mode:'initial',complete:false},text:'x'.repeat(4000)};
 const messages=[{role:'user',content:'Keep my instructions verbatim.'},...pair('a','sdr_stream_read',data),...pair('b','sdr_stream_read',data)];
 const before=JSON.stringify(messages);
 const projected=historyView(messages);
 assert.equal(JSON.stringify(messages),before);
 assert.deepEqual(projected[0],messages[0]);
 assert.deepEqual(projected[2],messages[2]);
 assert.equal(JSON.parse(projected[4].content).data.identical_to_tool_call_id,'a');
 assert.ok(Buffer.byteLength(JSON.stringify(projected))<Buffer.byteLength(before));
});

test('distinct changes, master prompts and mutation receipts remain intact',()=>{
 const messages=[...pair('a','sdr_stream_read',{changes:[{before:1,after:2}]}),...pair('b','sdr_stream_read',{changes:[{before:2,after:3}]}),...pair('c','sdr_master_prompts',{text:'x'.repeat(4000)}),...pair('d','sdr_master_prompts',{text:'x'.repeat(4000)}),...pair('e','sdr_write',{event_id:'one'}),...pair('f','sdr_write',{event_id:'one'})];
 assert.deepEqual(historyView(messages),messages);
});
