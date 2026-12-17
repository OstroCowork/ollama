'use strict';

/**
 * Ollama Provider Adapter (adapter.cjs)
 * URL-based adapter supporting any local, LAN, or remote Ollama server URL
 * with optional Bearer auth, OpenAI SSE + native Ollama NDJSON stream parsing,
 * and /api/tags model discovery.
 */

function normalizeRoot(baseUrl) {
  return String(baseUrl || 'http://127.0.0.1:11434/v1').trim().replace(/\/+$/, '');
}

function buildRequest(input) {
  const root = normalizeRoot(input.baseUrl);
  const url = root.endsWith('/chat/completions')
    ? root
    : root.endsWith('/v1')
      ? `${root}/chat/completions`
      : `${root}/v1/chat/completions`;

  const headers = { 'Content-Type': 'application/json' };
  const key = String(input.apiKey || '').trim();
  if (key) headers['Authorization'] = `Bearer ${key}`;

  const body = {
    model: input.model,
    stream: input.stream !== false,
    ...(input.tools && input.tools.length > 0 ? { tools: input.tools, tool_choice: 'auto' } : {}),
    messages: input.messages,
  };

  return { url, method: 'POST', headers, body };
}

function parseStreamLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  // Support both OpenAI-compatible SSE (`data: {...}`) and native Ollama NDJSON (`{...}`)
  const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
  if (!payload || payload === '[DONE]') return { done: true };

  let parsed;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }

  // OpenAI-compatible Ollama chunk
  if (Array.isArray(parsed.choices)) {
    const deltaObj = parsed.choices[0] && parsed.choices[0].delta ? parsed.choices[0].delta : null;
    const toolCalls = deltaObj && Array.isArray(deltaObj.tool_calls)
      ? deltaObj.tool_calls.map((tc) => ({
          index: typeof tc.index === 'number' ? tc.index : 0,
          id: tc.id,
          name: tc.function && tc.function.name,
          argumentsDelta: tc.function && tc.function.arguments,
        }))
      : undefined;
    return {
      delta: deltaObj ? deltaObj.content || '' : '',
      reasoningDelta: deltaObj ? deltaObj.reasoning_content || deltaObj.reasoning || deltaObj.thinking || '' : '',
      ...(toolCalls ? { toolCalls } : {}),
      ...(parsed.usage ? { usage: parsed.usage } : {}),
    };
  }

  // Native Ollama NDJSON chunk
  if (parsed.message && typeof parsed.message === 'object') {
    return {
      delta: typeof parsed.message.content === 'string' ? parsed.message.content : '',
      reasoningDelta: typeof parsed.message.thinking === 'string' ? parsed.message.thinking : '',
      ...(parsed.done ? { done: true } : {}),
      ...(parsed.prompt_eval_count || parsed.eval_count
        ? {
            usage: {
              prompt_tokens: parsed.prompt_eval_count || 0,
              completion_tokens: parsed.eval_count || 0,
            },
          }
        : {}),
    };
  }

  return null;
}

function parseResponse(rawJson) {
  const choiceMsg = rawJson && rawJson.choices && rawJson.choices[0] && rawJson.choices[0].message;
  const msg = choiceMsg || (rawJson && rawJson.message) || {};
  const toolCalls = Array.isArray(msg.tool_calls)
    ? msg.tool_calls.map((tc, i) => ({
        id: String(tc.id || `call_${i}`),
        name: String((tc.function && tc.function.name) || ''),
        arguments:
          typeof (tc.function && tc.function.arguments) === 'string'
            ? tc.function.arguments
            : JSON.stringify((tc.function && tc.function.arguments) || {}),
      }))
    : [];
  return {
    content: typeof msg.content === 'string' ? msg.content : '',
    reasoning: typeof msg.reasoning_content === 'string' ? msg.reasoning_content : typeof msg.thinking === 'string' ? msg.thinking : '',
    toolCalls,
    usage: rawJson && rawJson.usage ? rawJson.usage : undefined,
  };
}

function buildModelsRequest(baseUrl, apiKey) {
  const host = normalizeRoot(baseUrl).replace(/\/v1$/i, '');
  const headers = {};
  if (apiKey && String(apiKey).trim()) headers['Authorization'] = `Bearer ${String(apiKey).trim()}`;
  return { url: `${host}/api/tags`, headers };
}

function parseModelsResponse(rawJson) {
  const list = Array.isArray(rawJson && rawJson.models) ? rawJson.models : [];
  return list
    .filter((m) => m && typeof m.name === 'string')
    .map((m) => ({ id: m.name, name: m.name }));
}

module.exports = {
  id: 'ollama',
  buildRequest,
  parseStreamLine,
  parseResponse,
  buildModelsRequest,
  parseModelsResponse,
};
