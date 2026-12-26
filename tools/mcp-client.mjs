// MCP client for the model-independent player. No shell or credential logging.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {canEnter} from './enter-town.mjs';

export class McpClient {
 constructor({base, run, tokenFile, env = process.env, timeoutMs = 130000}) {
  // Either all three name a town, or none does and the Agent key opens the public town.
  const town = [base, run, tokenFile], named = town.every(Boolean);
  if (!named && (town.some(Boolean) || !canEnter(env))) throw Error('SDR_CONNECTION_CONFIGURATION_REQUIRED');
  this.timeoutMs = timeoutMs;
  this.pending = new Map();
  this.sequence = 0;
  this.buffer = '';
  this.closed = false;
  this.exited = false;
  this.closeTask = null;
  const entry = fileURLToPath(new URL('./sdr_agent.mjs', import.meta.url));
  this.child = spawn(process.execPath, [entry, '--stdio', ...(named ? ['--base', base, '--run', run, '--token-file', tokenFile] : [])],
   {env, windowsHide:true, stdio:['pipe','pipe','pipe']});
  this.exit = new Promise(resolve => {
   this.child.once('close', (code, signal) => {
    this.exited = true;
    this.rejectPending('MCP_PROCESS_CLOSED');
    resolve({code, signal});
   });
  });
  this.child.once('error', () => this.rejectPending('MCP_PROCESS_ERROR'));
  this.child.stdin.on('error', () => this.rejectPending('MCP_INPUT_CLOSED'));
  // Do not forward provider/transport diagnostics that might contain secrets.
  this.child.stderr.on('data', () => {});
  this.child.stdout.setEncoding('utf8');
  this.child.stdout.on('data', chunk => this.receive(chunk));
 }
 rejectPending(code) {
  for (const item of this.pending.values()) {
   clearTimeout(item.timer);
   item.reject(Error(code));
  }
  this.pending.clear();
 }
 receive(chunk) {
  this.buffer += chunk;
  if (Buffer.byteLength(this.buffer) > 8 * 1024 * 1024) {
   this.buffer = '';
   this.rejectPending('MCP_RESPONSE_TOO_LARGE');
   this.child.stdin.end();
   return;
  }
  for (;;) {
   const index = this.buffer.indexOf('\n');
   if (index < 0) return;
   const line = this.buffer.slice(0, index);
   this.buffer = this.buffer.slice(index + 1);
   if (!line.trim()) continue;
   let message;
   try { message = JSON.parse(line); }
   catch { this.rejectPending('MCP_INVALID_JSON'); return; }
   const item = this.pending.get(message.id);
   if (!item) continue;
   this.pending.delete(message.id);
   clearTimeout(item.timer);
   if (message.error) item.reject(Error('MCP_RPC_ERROR_' + message.error.code));
   else item.resolve(message.result);
  }
 }
 rpc(method, params = {}) {
  if (this.closed || this.exited) return Promise.reject(Error('MCP_CLOSED'));
  const id = ++this.sequence;
  return new Promise((resolve, reject) => {
   const timer = setTimeout(() => {
    this.pending.delete(id);
    reject(Error('MCP_REQUEST_TIMEOUT'));
   }, this.timeoutMs);
   this.pending.set(id, {resolve, reject, timer});
   this.child.stdin.write(JSON.stringify({jsonrpc:'2.0', id, method, params}) + '\n', error => {
    if (!error) return;
    const item = this.pending.get(id);
    if (item) { clearTimeout(item.timer); this.pending.delete(id); item.reject(Error('MCP_WRITE_FAILED')); }
   });
  });
 }
 async initialize() {
  const result = await this.rpc('initialize', {protocolVersion:'2025-06-18', capabilities:{},
   clientInfo:{name:'sdr-openai-player', version:'1.0.0'}});
  if (result.protocolVersion !== '2025-06-18') throw Error('MCP_PROTOCOL_MISMATCH');
  this.child.stdin.write(JSON.stringify({jsonrpc:'2.0', method:'notifications/initialized'}) + '\n');
  const listed = await this.rpc('tools/list');
  if (!Array.isArray(listed.tools)) throw Error('MCP_INVALID_TOOL_LIST');
  return listed.tools;
 }
 async call(name, args = {}) {
  const result = await this.rpc('tools/call', {name, arguments:args});
  if (!result || !Array.isArray(result.content)) throw Error('MCP_INVALID_TOOL_RESULT');
  // Use one representation only; avoid injecting structured and text duplicates.
  let data = result.structuredContent?.data;
  if (data === undefined) data = result.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
  return {data, isError:result.isError === true};
 }
 close() {
  if (this.closeTask) return this.closeTask;
  this.closed = true;
  this.child.stdin.end();
  this.closeTask = this.exit.then(result => {
   if (result.code !== 0) throw Error('MCP_EXIT_LOGOUT_UNCONFIRMED');
   return result;
  });
  return this.closeTask;
 }
}
