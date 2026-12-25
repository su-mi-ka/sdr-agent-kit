// OpenAI-compatible inference transport. No SDR credentials or world execution.
import fs from 'node:fs';

export function inferenceConfig(env = process.env) {
  const raw = env.SDR_LLM_BASE_URL || env.OPENAI_BASE_URL;
  const model = env.SDR_LLM_MODEL;
  if (!raw || !model) throw Error('LLM_BASE_URL_AND_MODEL_REQUIRED');
  const base = new URL(raw);
  if (base.username || base.password || base.search || base.hash ||
      !(base.protocol === 'https:' || (base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname)))) {
    throw Error('INVALID_LLM_BASE_URL');
  }
  const positive = (key, fallback) => {
    const value = Number(env[key] || fallback);
    if (!Number.isSafeInteger(value) || value < 1) throw Error('INVALID_' + key);
    return value;
  };
  const key = env.SDR_LLM_API_KEY_FILE
    ? fs.readFileSync(env.SDR_LLM_API_KEY_FILE, 'utf8').replace(/^\uFEFF/, '').trim()
    : (env.SDR_LLM_API_KEY || env.OPENAI_API_KEY || '');
  if (/[\r\n]/.test(key)) throw Error('INVALID_LLM_API_KEY');
  const contextTokens = positive('SDR_LLM_CONTEXT_TOKENS', 32768);
  const outputTokens = positive('SDR_LLM_OUTPUT_TOKENS', 4096);
  const reserveTokens = positive('SDR_LLM_RESERVE_TOKENS', 2048);
  if (outputTokens + reserveTokens >= contextTokens) throw Error('INVALID_CONTEXT_BUDGET');
  return {
    url: base.href.replace(/\/+$/, '') + '/chat/completions',
    model, key, contextTokens, outputTokens, reserveTokens,
    inputBytes: Math.min(positive('SDR_LLM_MAX_INPUT_BYTES', contextTokens - outputTokens - reserveTokens), contextTokens - outputTokens - reserveTokens),
    timeoutMs: positive('SDR_LLM_TIMEOUT_MS', 120000),
  };
}

export function openaiTools(mcpTools) {
  return mcpTools.map(tool => ({type:'function', function:{
    name:tool.name, description:tool.description, parameters:tool.inputSchema,
  }}));
}

export async function complete(config, messages, tools, {fetchImpl = fetch, countTokens, signal} = {}) {
  if (!Array.isArray(messages) || !Array.isArray(tools)) throw Error('INVALID_INFERENCE_INPUT');
  const input = {messages, tools};
  const serialized = JSON.stringify(input);
  const inputBytes = Buffer.byteLength(serialized);
  const budget = config.contextTokens - config.outputTokens - config.reserveTokens;
  // Byte budget is an explicit conservative policy, not an exact tokenizer count.
  // A host may supply its model-specific chat-template tokenizer instead.
  let tokenCount = null;
  if (countTokens) {
    tokenCount = await countTokens(input);
    if (!Number.isSafeInteger(tokenCount) || tokenCount < 0) throw Error('INVALID_TOKEN_COUNT');
    if (tokenCount > budget) throw Error('INPUT_TOKEN_BUDGET_EXCEEDED');
  } else if (inputBytes > config.inputBytes) {
    throw Error('INPUT_BYTE_BUDGET_EXCEEDED');
  }
  const body = {model:config.model, messages, stream:false, max_tokens:config.outputTokens,
    ...(tools.length ? {tools, tool_choice:'auto'} : {})};
  let response;
  try {
    response = await fetchImpl(config.url, {method:'POST', redirect:'error',
      headers:{'content-type':'application/json', ...(config.key ? {authorization:'Bearer ' + config.key} : {})},
      body:JSON.stringify(body), signal:signal ? AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]) : AbortSignal.timeout(config.timeoutMs)});
  } catch (error) {
    throw Error(error?.name === 'TimeoutError' || error?.name === 'AbortError'
      ? 'LLM_TIMEOUT' : 'LLM_TRANSPORT_FAILED');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('LLM_HTTP_' + response.status);
  }
  let result;
  try { result = await response.json(); } catch { throw Error('LLM_INVALID_JSON'); }
  if (result.error) throw Error('LLM_PROVIDER_ERROR');
  const choice = result.choices?.[0];
  const message = choice?.message;
  if (!message || message.role !== 'assistant') throw Error('LLM_INVALID_MESSAGE');
  if (choice.finish_reason === 'length') throw Error('LLM_OUTPUT_INCOMPLETE');
  const allowed = new Set(tools.map(tool => tool.function.name));
  const ids = new Set();
  const calls = message.tool_calls || [];
  if (!Array.isArray(calls)) throw Error('LLM_INVALID_TOOL_CALLS');
  const parsedCalls = calls.map(call => {
    if (call.type !== 'function' || typeof call.id !== 'string' || !call.id || ids.has(call.id) ||
        !allowed.has(call.function?.name) || typeof call.function.arguments !== 'string') {
      throw Error('LLM_INVALID_TOOL_CALL');
    }
    ids.add(call.id);
    let args;
    try { args = JSON.parse(call.function.arguments); } catch { throw Error('LLM_INVALID_TOOL_ARGUMENTS'); }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('LLM_INVALID_TOOL_ARGUMENTS');
    return {id:call.id, name:call.function.name, arguments:args};
  });
  if (message.content !== null && message.content !== undefined && typeof message.content !== 'string') {
    throw Error('LLM_INVALID_CONTENT');
  }
  const usage = {};
  for (const field of ['prompt_tokens','completion_tokens','total_tokens']) {
    const value = result.usage?.[field];
    usage[field] = Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  return {message:{role:'assistant', content:message.content || null,
      ...(calls.length ? {tool_calls:calls} : {})}, calls:parsedCalls,
    metrics:{input_bytes:inputBytes, measured_input_tokens:tokenCount,
      counting_method:countTokens ? 'host_model_tokenizer' : 'byte_budget_not_token_measurement',
      usage, requested_model:config.model, reported_model:result.model || null}};
}
