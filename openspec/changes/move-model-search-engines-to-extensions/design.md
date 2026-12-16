## Context

See `proposal.md` for motivation. The core already has a stable external engine contract (`lib/external_engines.js`: `apiVersion: 1`, `requiresKey`, `search({query, maxResults, timeRange, keys, fetch, signal})`) and safe extension installer/discovery in plugin and MCP. The 7 keyed extensions in 1.3.0 proved that path. `openai`, `gemini`, `claude` differ from those adapters in four ways: they are explicit-only (never auto-routed because of per-call billing), they have user-configurable model/base URL fields, Gemini accepts two env names, and they are currently also built into the MCP server.

## Goals / Non-Goals

**Goals:**
- Move all three engines into official one-engine npm packages without duplicating model/provider logic in core.
- Preserve existing routing behavior (explicit-only, never default chain/Auto/pool), saved keys, custom model/base URL config, and MCP option env vars.
- Make 1.3.2 users with configured keys migrate automatically via `lib/engine_migrations.json`.

**Non-Goals:**
- Do not move other keyed engines (metaso, yandex, etc.) in this change.
- Do not change default models (`gpt-6-luna`, `gemini-3.8-flash`, `claude-sonnet-5-5`) or API endpoints/shapes.
- Do not add model/base URL fields to the settings UI; existing config fields and MCP env vars stay supported programmatically.

## Decisions

### Extension packages are standalone copies of the three adapters

Create `packages/{openai,gemini,claude}-engine/` with the same package layout as the 1.3.0 engine extensions (`dsh.freeSearch`, `freeSearchEngine`, package README, version `0.1.0`). The request/response parsing code moves from `lib/engines/{openai,gemini,claude}.js` into the packages; shared helpers (`stripTags`, `uniqueSources`, `stripTrackingParams`) are copied minimally or implemented inline so extension packages have no dependency on core files. `lib/engines/{openai,gemini,claude}.js` and their imports/exports are deleted.

### Protocol additions: explicitOnly, options, credential fallbacks

Add four additive fields to the external engine contract; existing packages need no changes.

1. **`explicitOnly: boolean`** (validated when present): external explicit-only engines remain discoverable/installable and callable by explicit id or explicit `engines` list, but are excluded from default chain defaults, Auto routing candidates, language pools, and automatic `multi_search` pools. `setExternalEngines` keeps a runtime set of explicit-only external ids so core routing helpers and MCP `MCP_FREE_ENGINES` / auto candidates honor it.

2. **`options`** declaration:
   ```js
   options: {
     model: { config: "openaiModel", mcpEnv: "MCP_OPENAI_MODEL" },
     baseUrl: { config: "openaiBaseUrl", mcpEnv: "MCP_OPENAI_BASE_URL" },
   }
   ```
   The core accepts only descriptors whose `config` is in the fixed non-secret set `openaiModel|openaiBaseUrl|geminiModel|geminiBaseUrl|claudeModel|claudeBaseUrl` and whose `mcpEnv` is in the matching fixed set `MCP_OPENAI_MODEL|MCP_OPENAI_BASE_URL|MCP_GEMINI_MODEL|MCP_GEMINI_BASE_URL|MCP_CLAUDE_MODEL|MCP_CLAUDE_BASE_URL` (one-to-one pairing). Invalid/secret-requesting descriptors are ignored with a discovery failure reason. `searchContext` gains `options: { [optionName]: value }` with only non-empty resolved values. The plugin runner resolves `config` from `current()`, while MCP resolves `mcpEnv` from `process.env`. Config fields `openaiModel/BaseUrl`, `geminiModel/BaseUrl`, `claudeModel/BaseUrl` remain in `Config` as hidden compatibility settings so existing profile configs keep working. MCP keeps its existing `MCP_*_MODEL` / `MCP_*_BASE_URL` env names by resolving them through the same descriptor.

3. **`keyFallbacks: { canonicalEnv: [aliasEnv, ...] }`** (validated): plugin and MCP resolve the canonical `requiresKey` credential first and then fallback aliases; the resolved value is supplied under the canonical key name in `keys`. For Gemini: `requiresKey: ["GEMINI_API_KEY"]`, `keyFallbacks: { GEMINI_API_KEY: ["GOOGLE_API_KEY"] }`. `REQUIRED_CREDENTIALS`/credential UI/doctor include the alias in availability checks where appropriate so settings and diagnostics do not claim missing when only `GOOGLE_API_KEY` is configured.

4. **Legacy fields**: extend `LEGACY_EXTERNAL_KEY_FIELDS` with `OPENAI_API_KEY → openaiApiKey`, `GEMINI_API_KEY → geminiApiKey`, `ANTHROPIC_API_KEY → claudeApiKey`. The existing config fields remain in `Config` schema (same compatibility pattern as the 7 moved engines).

### Routing and UI semantics

- Remove `openai`, `gemini`, `claude` from `engine_meta.js` built-in lists; `ALL_ENGINES` becomes 36 (18 keyless, 18 keyed), `EXPLICIT_ONLY_ENGINES` shrinks to 7 built-ins. `TIME_ENGINES` unchanged.
- The client built-in `ENGINES` list loses the three entries; `MODEL_SEARCH_ENGINES` grouping derives from built-ins plus installed external engines marked `explicitOnly` (or a `kind` field in future); installed model extensions render with extension badge, key management, and the existing billed / explicit-only hint. Remove old inline key state for the three built-ins; extension credential cards handle their keys.
- Prompt/list filters naturally stop showing them when not installed; when installed they are listed like other extensions. They remain excluded from automatic pools/chains by explicit-only semantics.

### MCP behavior

- Remove the three built-ins from `lib/mcp_engines.js` imports/switch, `MCP_ENGINE_IDS`, `MCP_KEYED_ENGINES`, `MCP_ENGINE_CREDENTIALS`, and `lib/mcp_server.js` built-in credential map.
- MCP extension loader already constructs `searchContext`; extend it to pass resolved `options` from allowlisted `mcpEnv` and key fallbacks. `doctor` includes installed extension credential requirements/aliases; explicit-only extensions are not added to `MCP_FREE_ENGINES` auto candidates.
- Users running MCP without extensions lose the three built-ins (same policy as 1.3.0); docs show `npx -y -p dsh-free-search -p dsh-free-search-engine-openai dsh-free-search-mcp` and `MCP_EXTENSIONS_DIR`.

### Migration manifest entries

Add three entries to `lib/engine_migrations.json` with `movedIn` set to the release version carrying this change (next patch after 1.3.2, e.g. `1.3.3`), package names, credential names (`GEMINI_API_KEY` plus `GOOGLE_API_KEY` as a second trigger env for auto-install detection), and legacy field mappings. Existing 1.3.2 updater already supports the manifest, so users upgrading from 1.3.2 with keys configured get packages auto-installed. Add packages to `INSTALLABLE_ENGINES` with labels/descriptions/links and billing metadata.

## Risks / Trade-offs

- **[Extension cannot read secret fields]** Options are intentionally limited to non-secret model/base URL fields; passing arbitrary config would leak other engines' API keys. Mitigation: fixed allowlists in core and tests asserting secret-field declarations are ignored.
- **[Gemini key aliases]** `requiresKey` semantics remain "all declared keys required"; aliases are a separate field so existing packages do not change semantics. Mitigation: validate alias names and test both direct and fallback resolution in plugin and MCP.
- **[Installed extension changes routing]** A naive external engine would become enabled by default and enter fallback chains, which is wrong for per-call billed model engines. Mitigation: `explicitOnly` runtime set tested across route, chain, pool, and MCP auto candidates.
- **[MCP breaking for users without extensions]** Same trade-off as 1.3.0 keyed split; documented upgrade instructions. Mitigation: migration only affects plugin profile; MCP users must pass `-p` packages or set `MCP_EXTENSIONS_DIR`.

## Migration Plan

1. Publish the three extension packages `0.1.0` to npm before/with the core release.
2. Release core patch version (e.g. `1.3.3`) removing the built-ins and adding manifest entries + protocol metadata.
3. Verify plugin-internal upgrade from `1.3.2` with saved `openaiApiKey`/`geminiApiKey`/`claudeApiKey` auto-installs matching packages and resolves keys after restart.
4. Rollback: republish/revert core to 1.3.2; extension packages can remain installed harmlessly (unknown ids ignored when not in manifest/catalog).
