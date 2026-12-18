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
    ...(Number(input.maxTokens) > 0 ? { max_tokens: Number(input.maxTokens) } : {}),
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

function heuristicTiers(list, fallback) {
  const pick = (regex) => list.find((m) => regex.test(m));
  const reasoningModel = pick(/(r1|qwq|thinking|reason|70b|72b|32b|34b|405b|pro\b)/i) || fallback;
  const codingModel = pick(/(coder|codellama|codestral|devstral|starcoder|deepseek|qwen)/i) || fallback;
  const fastModel = pick(/(1b\b|1\.5b|3b\b|4b\b|7b\b|8b\b|mini|nano|lite|fast|phi|gemma)/i) || fallback;
  return {
    reasoning: { modelId: reasoningModel, effort: 'high' },
    coding: { modelId: codingModel, effort: 'medium' },
    fast: { modelId: fastModel, effort: 'low' },
  };
}

function clampSuggestionSet(obj, list, fallbackSet, allowed, defaultModel) {
  let validCount = 0;
  const pickSlot = (tier, defEffort) => {
    const raw = obj && obj[tier];
    const id = raw && typeof raw.modelId === 'string' ? raw.modelId.trim() : '';
    const eff = raw && typeof raw.effort === 'string' ? raw.effort.trim().toLowerCase() : '';
    const effort = eff === 'low' || eff === 'medium' || eff === 'high' ? eff : defEffort;
    if (id && allowed.has(id)) {
      validCount += 1;
      return { modelId: id, effort };
    }
    const fb = fallbackSet[tier] && allowed.has(fallbackSet[tier].modelId) ? fallbackSet[tier].modelId : defaultModel;
    return { modelId: fb, effort };
  };
  const set = {
    reasoning: pickSlot('reasoning', 'high'),
    coding: pickSlot('coding', 'medium'),
    fast: pickSlot('fast', 'low'),
  };
  return validCount > 0 ? set : null;
}

async function suggestTiers(req, fetchFn) {
  const imported = Array.isArray(req && req.importedModels) ? req.importedModels : Array.isArray(req) ? req : [];
  const list = Array.from(new Set(imported.map((m) => String(m || '').trim()).filter(Boolean)));
  if (list.length === 0) throw new Error('No imported models found for this provider. Fetch or add models first.');
  const allowed = new Set(list);
  const rawDefault = req && typeof req.defaultModel === 'string' ? req.defaultModel.trim() : '';
  const fallback = rawDefault && allowed.has(rawDefault) ? rawDefault : list[0];
  const pluginSet = heuristicTiers(list, fallback);
  const cleanUrl = req && typeof req.baseUrl === 'string' ? req.baseUrl.trim() : '';
  const cleanKey = req && typeof req.apiKey === 'string' ? req.apiKey.trim() : '';
  const providerId = (req && req.providerId) || 'ollama';
  const httpFetch = typeof fetchFn === 'function' ? fetchFn : fetch;

  if (cleanUrl) {
    try {
      const httpReq = buildRequest({
        baseUrl: cleanUrl,
        apiKey: cleanKey || undefined,
        model: fallback,
        stream: false,
        effort: 'low',
        tools: [],
        messages: [
          { role: 'system', content: 'Return strict JSON only. Use only model IDs listed by the user.' },
          {
            role: 'user',
            content:
              `Classify ONLY from these imported model IDs into reasoning/coding/fast tiers: ${JSON.stringify(list)}\n` +
              'Every "modelId" MUST be copied verbatim from the array above. ' +
              'Respond ONLY with raw JSON: {"reasoning":{"modelId":"...","effort":"high"},"coding":{"modelId":"...","effort":"medium"},"fast":{"modelId":"...","effort":"low"}}',
          },
        ],
      });
      const res = await httpFetch(httpReq.url, {
        method: httpReq.method,
        headers: httpReq.headers,
        body: JSON.stringify(httpReq.body),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const parsed = parseResponse(await res.json());
        const clean = String(parsed.content || '').replace(/```json|```/gi, '').trim();
        const start = clean.indexOf('{');
        const end = clean.lastIndexOf('}');
        if (start !== -1 && end > start) {
          const obj = JSON.parse(clean.slice(start, end + 1));
          const aiSet = clampSuggestionSet(obj, list, pluginSet, allowed, fallback);
          if (aiSet) return { tierMap: { providerId, ...aiSet }, source: 'ai', usedProvider: 'ollama', usedModel: fallback };
        }
      }
    } catch {
      // fall back to plugin heuristic
    }
  }
  return { tierMap: { providerId, ...pluginSet }, source: 'plugin' };
}

function applyPromptCache(input) {
  const nextBody = { ...(input.body || {}), keep_alive: '15m' };
  if (nextBody.stream === true) {
    nextBody.stream_options = { include_usage: true };
  }
  if (input.toolChoice && Array.isArray(nextBody.tools) && nextBody.tools.length > 0) {
    nextBody.tool_choice = input.toolChoice;
  }
  return { body: nextBody, headers: input.headers, cacheApplied: true };
}

module.exports = {
  id: 'ollama',
  buildRequest,
  applyPromptCache,
  parseStreamLine,
  parseResponse,
  buildModelsRequest,
  parseModelsResponse,
  suggestTiers,
};
