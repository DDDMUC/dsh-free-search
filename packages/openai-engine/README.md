# OpenAI built-in search engine extension

Optional external engine for dsh-free-search.

## Install

```sh
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-openai
```

Requires `OPENAI_API_KEY` in the environment or the credentials center. Billed per search; explicit selection only. Optional `openaiModel` / `openaiBaseUrl` config fields and `MCP_OPENAI_MODEL` / `MCP_OPENAI_BASE_URL` environment variables are forwarded.

## Uninstall

```sh
dsh plugin --profile web remove dsh-free-search-engine-openai
```

After uninstall, the openai engine disappears from the engine list.
