# dsh-free-search

[![ci](https://github.com/DDDMUC/dsh-free-search/actions/workflows/ci.yml/badge.svg)](https://github.com/DDDMUC/dsh-free-search/actions/workflows/ci.yml)

**Multi-engine web search and fetching for DeepSeek Harness: keyless engines work out of the box, with optional keyed extensions, academic search and a standalone MCP server.**

[中文](./README.md) · [English](./README.en.md)

![Settings overview](assets/ui-overview.png)

## Highlights

- **39 built-in engines**: 18 keyless engines and 21 keyed engines.
- **7 optional extension engines**: `brave`, `outcrawl`, `tinyfish`, `jina`, `baidu`, `kimi`, `aliyun` are installed separately instead of being bundled into the core.
- **Automatic fallback and cooldown**: failures are classified (quota / auth / bot-wall / transient / invalid-response), fallback moves to the next engine and cools failing engines per process; configurable with `fallbackOn`.
- **Tools**: core `web_search` / `web_fetch`; plugin tools `advanced_search`, `multi_search`, `research`, `cache_search`, `domain_search`, `scholar_fulltext`, `scholar_citations`, `platform_search`, `video_search`, `weather`, `free_search_test`, `parallel_fetch`.
- **One-Tool Toolbox (`toolbox`)**: with the option on, the long-tail tools (weather, video_search, domain_search, multi_search, research, cache_search, platform_search, free_search_test, scholar_fulltext, scholar_citations) no longer declare their schemas to the model one by one; a single `extra_search({ mode, args })` tool reaches them, and each call still runs the mapped tool's own definition, so behaviour is unchanged. `advanced_search` stays a top-level tool (see [docs/tools.md](./docs/tools.md), Chinese).
- **Academic search**: `domain_search engine=scholar` aggregates OpenAlex / Crossref / arXiv / Semantic Scholar / PubMed / Europe PMC / OpenAIRE / DOAJ / ChinaXiv; `scholar_fulltext` and `scholar_citations` cover open-access full text and citation graphs (see [docs/academic.md](./docs/academic.md), Chinese).
- **Fetch quality chain**: direct → browser → Exa/Firecrawl/Crawl4AI → optional DeepSeek-compatible endpoint. `web_fetch` includes SSRF protection, proxy support and PDF handling. The Parallel fallback is `off` by default; optional `ask` mode asks the user after a failed fetch before sending the URL.
- **Web settings**: engine switching, API keys, multi-key, allowlist/fallback order, language pools, safe search, paged prompt editing, extension install/uninstall, diagnostics and upgrade.
- **MCP server (stdio)**: standalone via npx, 14 tools, loads optional extension engine packages (see [docs/mcp.md](./docs/mcp.md), Chinese).

## Installation

Requires **DSH 0.2.1-rc.2 through 0.3.x** (`engines.dsh` = `>=0.2.1-rc.2 <0.4.0-0`).

```sh
# From npm
dsh plugin --profile web add dsh-free-search

# Or from a local checkout
git clone https://github.com/DDDMUC/dsh-free-search.git
dsh plugin --profile web add /path/to/dsh-free-search
```

Restart afterwards:

```sh
dsh web
```

The plugin takes over an unset or still-default `web.searchProvider` / `web.fetchProvider`; an explicitly selected other provider is left alone. Clean provider references from the profile before uninstalling (see [docs/settings.md](./docs/settings.md), Chinese).

## Optional extension engines

These 7 keyed engines ship as separate npm extension packages. Install them from the Settings → Extensions area or with one command:

| id | Package | Credential | Time filter |
|---|---|---|---|
| `brave` | `dsh-free-search-engine-brave` | `BRAVE_API_KEY` | yes |
| `outcrawl` | `dsh-free-search-engine-outcrawl` | `OUTCRAWL_API_KEY` | no |
| `tinyfish` | `dsh-free-search-engine-tinyfish` | `TINYFISH_API_KEY` | yes |
| `jina` | `dsh-free-search-engine-jina` | `JINA_API_KEY` | no |
| `baidu` | `dsh-free-search-engine-baidu` | `BAIDU_API_KEY` | yes |
| `kimi` | `dsh-free-search-engine-kimi` | `MOONSHOT_API_KEY` | no |
| `aliyun` | `dsh-free-search-engine-aliyun` | `DASHSCOPE_API_KEY` | no |

```sh
# Core + one extension
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-brave

# Core + several extensions
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-brave dsh-free-search-engine-baidu dsh-free-search-engine-kimi
```

- Since 1.3.0 these 7 engines are not bundled in the core; install the matching extension and it is discovered automatically (shown with an `EXT` badge).
- **Automatic migration on upgrade**: when a later release moves a built-in engine out of core and its package manifest declares the replacement extension, the in-plugin upgrade checks the credential center, legacy settings fields and environment variables after the core upgrade; if the engine's key is configured, it installs the extension into the same profile automatically. A failed extension install does not fail the core upgrade and can be retried from the Extensions area. Migration only triggers when crossing that engine's `movedIn` version, so a manually removed extension is not reinstalled later.
- Existing saved keys keep working through legacy config fields (`braveApiKey`, `baiduApiKey`, etc.).
- Full engine list, quota tiers and extension details: [docs/engines.md](./docs/engines.md) (Chinese).

## MCP server (stdio)

The repo ships a standalone stdio MCP server that does not need the DSH runtime:

```sh
npx -y -p dsh-free-search dsh-free-search-mcp
```

Tools (14): `web_search`, `advanced_search`, `web_fetch`, `multi_search`, `domain_search`, `scholar_fulltext`, `scholar_citations`, `platform_search`, `video_search`, `research`, `cache_search`, `free_search_test`, `doctor`, `weather`.

### MCP extension engines

The MCP server discovers extension packages with `dsh.freeSearch` from its sibling `node_modules` or `MCP_EXTENSIONS_DIR`, and adds them to tool schemas and routing:

```sh
npx -y -p dsh-free-search -p dsh-free-search-engine-brave dsh-free-search-mcp
```

```sh
MCP_EXTENSIONS_DIR=/path/to/profile/node_modules npx -y -p dsh-free-search dsh-free-search-mcp
```

A missing key for one extension only fails that engine. Claude Desktop config, environment variables and discovery rules: [docs/mcp.md](./docs/mcp.md) (Chinese).

## Documentation

| Document | Contents |
|---|---|
| [docs/engines.md](./docs/engines.md) | Built-in and extension engines, quota tiers, links |
| [docs/settings.md](./docs/settings.md) | Settings page, config file, prompts, failure classes, fetch takeover, extraction, proxy |
| [docs/tavily-key-failover.md](./docs/tavily-key-failover.md) | Tavily quota classification, per-key cooldown and same-request rotation |
| [docs/search-console.md](./docs/search-console.md) | Search Console settings redesign, key auto-switching card and accessibility details |
| [docs/tools.md](./docs/tools.md) | Search/fetch/research/platform/video/cache tools, time filters, local switcher |
| [docs/academic.md](./docs/academic.md) | Academic sources, `scholar` aggregation, `scholar_fulltext`, `scholar_citations` |
| [docs/mcp.md](./docs/mcp.md) | MCP tools, environment variables, extension loading |
| [docs/tests.md](./docs/tests.md) | Offline assertions and coverage |
| [docs/engine-quota-tiers.md](./docs/engine-quota-tiers.md) | Per-engine quota facts and default pool guidance |
| [docs/prompt-injection-preview.html](./docs/prompt-injection-preview.html) | Prompt injection preview |

## Quick notes

- First install uses keyless engines; no API key is required to search.
- Credential priority: credentials center (`~/.dsh/.credentials.yaml`) > settings page > environment variables.
- Prefer the settings page or `/free-search-engine` over editing YAML by hand.
- Tests: `npm test` (164 scripts, 2343 checks); a full privacy scan runs before pushes/releases.

[![dshq](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/gh-pages/dshq.svg)](https://github.com/DDDMUC/dsh-free-search/actions/workflows/ci.yml)

## License

MIT
