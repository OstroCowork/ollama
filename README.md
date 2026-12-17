# Ollama (`ollama`)

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./provider.json)
[![Version](https://img.shields.io/badge/version-v1.0.0-green.svg)](./CHANGELOG.md)
[![Type](https://img.shields.io/badge/type-providers-purple.svg)](https://marketplace.ostrojs.com/providers/ollama)
[![Category](https://img.shields.io/badge/category-llm--endpoint-orange.svg)](https://marketplace.ostrojs.com/providers/ollama)
[![Marketplace](https://img.shields.io/badge/Marketplace-providers%2Follama-0ea5e9.svg)](https://marketplace.ostrojs.com/providers/ollama)
[![Team](https://img.shields.io/badge/team-%40OstroCowork%2Fproviders-181717.svg)](https://github.com/OstroCowork)

> Official Ollama provider connecting via any configured Ollama server URL (local or remote) with Qwen 2.5 Coder, DeepSeek R1, and Llama 3.3.

- **Marketplace**: [https://marketplace.ostrojs.com/providers/ollama](https://marketplace.ostrojs.com/providers/ollama)
- **Maintainer Team**: `@OstroCowork/providers`

## Endpoint & Protocol

| Field | Value |
| :--- | :--- |
| **Default Base URL** | `http://127.0.0.1:11434/v1` |
| **Provider Type / Protocol** | `ollama` (OpenAI-compatible SSE + Native Ollama NDJSON / `/api/tags`) |
| **Auth Type** | `none` (optional `Authorization: Bearer <key>` if configured) |
| **Entry Point** | `adapter.cjs` |
| **Publisher Tier** | `official_default` |
| **Audience** | `system_only` |
| **Removable** | `true` |

## Adapter Implementation (`adapter.cjs`)

Exports `id: 'ollama'` along with `buildRequest`, `parseStreamLine`, `parseResponse`, `buildModelsRequest`, and `parseModelsResponse`:

- **Request Formatting (`buildRequest`)**:
  - Normalizes `baseUrl` (default `http://127.0.0.1:11434/v1`) and targets `root` if already ending in `/chat/completions`, `${root}/chat/completions` if ending in `/v1`, or `${root}/v1/chat/completions` otherwise.
  - Sets `Content-Type: application/json` and optionally attaches `Authorization: Bearer <apiKey>` when a non-empty `apiKey` is provided for protected remote endpoints.
  - Sends `{ model, stream: input.stream !== false, messages }` and includes `tools` with `tool_choice: 'auto'` when tools are supplied.
- **Streaming & Dual-Protocol Parsing (`parseStreamLine`)**:
  - Supports both OpenAI-compatible SSE lines (`data: {...}`, `[DONE]` → `{ done: true }`) and native Ollama NDJSON lines (`{...}`).
  - For OpenAI chunks (`Array.isArray(parsed.choices)`): extracts `choices[0].delta.content` as `delta`, `reasoning_content || reasoning || thinking` as `reasoningDelta`, `tool_calls` (`index`, `id`, `function.name`, `function.arguments`), and `parsed.usage`.
  - For native Ollama NDJSON (`parsed.message`): extracts `message.content` as `delta`, `message.thinking` as `reasoningDelta`, emits `{ done: true }` when `parsed.done` is truthy, and maps `prompt_eval_count` / `eval_count` to `usage: { prompt_tokens, completion_tokens }`.
- **Non-Streaming Parsing (`parseResponse`)**:
  - Reads `rawJson.choices[0].message` or falls back to native `rawJson.message`; extracts `content`, `reasoning` (`reasoning_content` or `thinking`), `tool_calls` (handling both string and object `arguments`), and `rawJson.usage`.
- **Model Discovery (`buildModelsRequest` / `parseModelsResponse`)**:
  - Strips trailing `/v1` from the normalized `baseUrl` and queries `GET` `${host}/api/tags` with optional `Authorization: Bearer <apiKey>`.
  - Maps `rawJson.models` entries (filtering for string `m.name`) to `{ id: m.name, name: m.name }`.

## Efforts & Capabilities

- **Supported Efforts**: `low`, `medium`, `high`
- **Tier Defaults**:
  - `reasoning`: `deepseek-r1:14b` (`effort: "high"`)
  - `coding`: `qwen2.5-coder:14b` (`effort: "medium"`)
  - `fast`: `qwen2.5-coder:7b` (`effort: "low"`)

## Supported Models

| Model ID | Display Name | Default |
| :--- | :--- | :---: |
| `qwen2.5-coder:14b` | Qwen 2.5 Coder 14B | Yes |
| `qwen2.5-coder:7b` | Qwen 2.5 Coder 7B | No |
| `deepseek-r1:14b` | DeepSeek R1 14B | No |
| `llama3.3:latest` | Llama 3.3 | No |

## Package Files

| File | Purpose |
| :--- | :--- |
| `provider.json` | Extension manifest, default models, tier defaults, and repository metadata |
| `adapter.cjs` | Ollama request builder, dual SSE/NDJSON stream parser, and `/api/tags` model discovery adapter |
| `README.md` | Package documentation |
| `CHANGELOG.md` | Version release history |

## Install

```text
ostro-cowork://install?type=providers&slug=ollama&repo=https://github.com/OstroCowork/ollama
```

---

© 2026 Amar Kumar Singh (OstroJS / Ostro Cowork) — Apache-2.0
