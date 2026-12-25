// Model-independent player: OpenAI-compatible inference -> MCP -> SDR.
import fs from 'node:fs';
import {McpClient} from './mcp-client.mjs';
import {PLAYER_PROMPT_EN} from './player-prompt.mjs';
import {inferenceConfig, openaiTools, complete} from './openai-client.mjs';

const SYSTEM = PLAYER_PROMPT_EN + '\n\nThis run is an assigned play session. Use stable request_id values, checkpoint only instructions you have finished processing, and when the session is complete return a final response without tool calls.';

function positive(name, fallback) {
 const value = Number(process.env[name] || fallback);
 if (!Number.isSafeInteger(value) || value < 1) throw Error('INVALID_' + name);
 return value;
}

async function main() {
 const config = inferenceConfig();
 const taskFile = process.env.SDR_TASK_FILE;
 if (!taskFile) throw Error('SDR_TASK_FILE_REQUIRED');
 const task = fs.readFileSync(taskFile, 'utf8').replace(/^\uFEFF/, '').trim();
 if (!task) throw Error('SDR_TASK_EMPTY');
 if (process.env.SDR_RESIDENCE_SESSION) throw Error('PLAYER_REQUIRES_OWNED_SESSION');
 const maxSteps = positive('SDR_PLAYER_MAX_STEPS', 40);
 const env = {...process.env};
 // The SDR adapter does not need the inference provider's credentials.
 for (const key of ['OPENAI_API_KEY','SDR_LLM_API_KEY','SDR_LLM_API_KEY_FILE']) delete env[key];
 const client = new McpClient({base:process.env.SDR_BASE_URL, run:process.env.SDR_RUN_ID,
   tokenFile:process.env.SDR_TOKEN_FILE, env});
 let stopping = false;
 const cancellation = new AbortController();
 let cleanupError = null;
 const stop = () => {
  stopping = true;
  cancellation.abort();
  void client.close().catch(error => { cleanupError = error; });
 };
 process.on('SIGINT', stop);
 process.on('SIGTERM', stop);
 try {
  const definitions = await client.initialize();
  if (stopping) return;
  const login = await client.call('sdr_login', {action:'login'});
  if (login.isError || login.data?.connected !== true) throw Error('PLAYER_LOGIN_UNCONFIRMED');
  const tools = openaiTools(definitions.filter(tool => tool.name !== 'sdr_login'));
  const messages = [{role:'system',content:SYSTEM},{role:'user',content:task}];
 const {historyView} = await import('./history-view.mjs');
 for (let step = 0; step < maxSteps && !stopping; step++) {
   let response;
   try { response = await complete(config, historyView(messages), tools, {signal:cancellation.signal}); }
   catch (error) {
    if (stopping) return;
    if (['INPUT_BYTE_BUDGET_EXCEEDED','INPUT_TOKEN_BUDGET_EXCEEDED'].includes(error.message)) {
     process.stdout.write(JSON.stringify({event:'session_budget_reached',reason:error.message,steps:step})+'\n');
     return; // finally logs out; do not lose history or retry a mutation to make room.
    }
    throw error;
   }
   process.stdout.write(JSON.stringify({event:'inference',step:step + 1,...response.metrics}) + '\n');
   if (stopping) break;
   messages.push(response.message);
   if (!response.calls.length) {
    // Player prose belongs in SDR narration; stdout contains metrics only.
    process.stdout.write(JSON.stringify({event:'session_completed',steps:step + 1}) + '\n');
    return;
   }
   for (const call of response.calls) {
    if (stopping) break;
    // Transport errors are fatal: a world mutation may already have committed.
    const result = await client.call(call.name, call.arguments);
    messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify(result)});
   }
  }
  if (!stopping) throw Error('PLAYER_STEP_BUDGET_EXHAUSTED');
 } finally {
  await client.close();
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  if (cleanupError) throw cleanupError;
 }
}

main().catch(error => {
 const code = /^[A-Z][A-Z0-9_]*$/.test(error?.message || '') ? error.message : 'PLAYER_FAILED';
 process.stderr.write(JSON.stringify({event:'session_failed',error:code}) + '\n');
 process.exitCode = 1;
});
