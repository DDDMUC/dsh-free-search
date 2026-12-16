# Gemini built-in search engine extension

Optional external engine for dsh-free-search.

## Install

```sh
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-gemini
```

Requires `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) in the environment or the credentials center. Billed per search; explicit selection only. Optional `geminiModel` / `geminiBaseUrl` config fields and `MCP_GEMINI_MODEL` / `MCP_GEMINI_BASE_URL` environment variables are forwarded.

## Uninstall

```sh
dsh plugin --profile web remove dsh-free-search-engine-gemini
```

After uninstall, the gemini engine disappears from the engine list.
