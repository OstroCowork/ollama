# Changelog

## 1.0.0
- Initial baseline release of the official `ollama` provider package (`provider.json` + `adapter.cjs`).
- Implemented local/LAN/remote Ollama adapter (`http://127.0.0.1:11434/v1`) with optional Bearer authentication, OpenAI `/v1/chat/completions` request formatting, dual OpenAI SSE + native Ollama NDJSON stream parsing, and `/api/tags` model discovery.
- Configured default models (`qwen2.5-coder:14b`, `qwen2.5-coder:7b`, `deepseek-r1:14b`, `llama3.3:latest`) and `tierDefaults` (`reasoning`, `coding`, `fast`).
