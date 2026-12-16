# Claude server-side web_search engine extension

Optional external engine for dsh-free-search.

## Install

```sh
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-claude
```

Requires `ANTHROPIC_API_KEY` in the environment or the credentials center. Billed per search; explicit selection only. Optional `claudeModel` / `claudeBaseUrl` config fields and `MCP_CLAUDE_MODEL` / `MCP_CLAUDE_BASE_URL` environment variables are forwarded.

## Uninstall

```sh
dsh plugin --profile web remove dsh-free-search-engine-claude
```

After uninstall, the claude engine disappears from the engine list.
