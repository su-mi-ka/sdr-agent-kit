// Prompt-only projection: retain original history and every distinct result.
import crypto from 'node:crypto';

export function historyView(messages) {
 const calls = new Map();
 const seen = new Map();
 return messages.map(message => {
  if (message.role === 'assistant') {
   for (const call of message.tool_calls || []) calls.set(call.id, call.function?.name);
  }
  if (message.role !== 'tool' || calls.get(message.tool_call_id) !== 'sdr_stream_read' || typeof message.content !== 'string') return message;
  let result;
  try { result = JSON.parse(message.content); } catch { return message; }
  if (result.isError || !result.data || typeof result.data !== 'object') return message;
  // Compare exact records, including clocks, cursors and completeness markers.
  // A changed delta or newly delivered instruction must never disappear.
  const original = message.content;
  const first = seen.get(original);
  if (!first) { seen.set(original, message.tool_call_id); return message; }
  const content = JSON.stringify({data:{identical_to_tool_call_id:first,original_bytes:Buffer.byteLength(original),sha256:crypto.createHash('sha256').update(original).digest('hex'),note:'Exact duplicate observation; consult the earlier retained tool result. No new evidence or acknowledgement.'},isError:false});
  return Buffer.byteLength(content) < Buffer.byteLength(original) ? {...message,content} : message;
 });
}
