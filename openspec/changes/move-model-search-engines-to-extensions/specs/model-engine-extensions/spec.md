## Purpose

Define the extension contract and compatibility behavior for moving the model-built-in paid search engines (`openai`, `gemini`, `claude`) out of the core plugin into separately installable official extension packages, preserving explicit-only routing, configurable model/base URL options and existing credentials.

## ADDED Requirements

### Requirement: Three official model-search extension packages exist
The repository SHALL provide three independently publishable packages: `dsh-free-search-engine-openai` (`packages/openai-engine`), `dsh-free-search-engine-gemini` (`packages/gemini-engine`) and `dsh-free-search-engine-claude` (`packages/claude-engine`). Each SHALL declare `dsh.freeSearch` in its manifest and export a `freeSearchEngine` with `apiVersion: 1`, the matching engine id, `time: false`, `explicitOnly: true`, a localized label and the required credential names.

#### Scenario: Extension metadata matches the moved engines
- **WHEN** each extension package entry is imported
- **THEN** its id is `openai`, `gemini` or `claude` respectively
- **AND** `time` is `false` and `explicitOnly` is `true`
- **AND** `openai` requires `OPENAI_API_KEY`, `claude` requires `ANTHROPIC_API_KEY`, and `gemini` requires `GEMINI_API_KEY` with `GOOGLE_API_KEY` as a fallback credential

#### Scenario: A missing key fails before any network request
- **WHEN** an extension's `search` is called without its required credential
- **THEN** it rejects with an error naming that credential before issuing a request

### Requirement: Core and MCP no longer bundle the three model engines
`openai`, `gemini` and `claude` SHALL be removed from the core built-in engine catalog, runners, prompt/tool schema engine lists, settings client built-in list, and MCP built-in engine/credential/switch lists. The built-in count SHALL become 36 (18 keyless + 18 keyed), with no implementation files remaining under `lib/engines/` for these three engines.

#### Scenario: Fresh core has no model engines
- **WHEN** the core plugin or MCP server is loaded without the three extension packages installed
- **THEN** `openai`, `gemini` and `claude` are not known engines
- **AND** they do not appear in settings, prompt engine ids, MCP schema enums or MCP doctor built-in credentials

#### Scenario: Existing core engines are unchanged
- **WHEN** the three engines are removed
- **THEN** the other 36 built-in engines remain, including all 18 keyless engines
- **AND** `EXPLICIT_ONLY_ENGINES` contains only the remaining applicable built-in engines (metaso, yandex, yuanbao, specstream, tapline, searchapi, serpapi)

### Requirement: External engines can declare explicit-only behavior
The external engine contract SHALL support an optional boolean `explicitOnly` field. An installed external engine with `explicitOnly: true` SHALL remain usable when explicitly named, but SHALL NOT be added to the default fallback chain, Auto routing, language pools, or automatic multi fan-out, matching the previous behavior of the model engines.

#### Scenario: Installed model extension is not selected automatically
- **WHEN** the OpenAI extension is installed and enabled but the user has not explicitly selected `openai`
- **THEN** Auto routing, default fallback and multi fan-out do not call it
- **AND** an explicit `engine: "openai"` request or explicit `engines: ["openai"]` call can invoke it

#### Scenario: Invalid explicitOnly declaration is ignored or rejected
- **WHEN** an external engine package declares `explicitOnly` with a non-boolean value
- **THEN** loading is refused with a validation reason instead of treating it as explicit-only

### Requirement: External engines can receive allowlisted non-secret options
The external engine contract SHALL support an optional `options` declaration mapping option names to core config fields and MCP environment variables. The core SHALL pass only values from an explicit allowlist of non-secret fields (`openaiModel`, `openaiBaseUrl`, `geminiModel`, `geminiBaseUrl`, `claudeModel`, `claudeBaseUrl`) and MCP variables (`MCP_OPENAI_MODEL`, `MCP_OPENAI_BASE_URL`, `MCP_GEMINI_MODEL`, `MCP_GEMINI_BASE_URL`, `MCP_CLAUDE_MODEL`, `MCP_CLAUDE_BASE_URL`); undeclared or non-allowlisted fields SHALL NOT be passed.

#### Scenario: Custom model and base URL reach the extension
- **WHEN** the user configures `openaiModel` / `openaiBaseUrl` or sets `MCP_OPENAI_MODEL` / `MCP_OPENAI_BASE_URL`
- **THEN** the OpenAI extension receives those values in its search context options and sends them in the request

#### Scenario: A package cannot request secret fields
- **WHEN** an external package declares an option field outside the non-secret allowlist (for example an API key field)
- **THEN** the core does not pass that value to the package

### Requirement: Existing credentials and key aliases continue to work
The external runner SHALL support optional credential fallback aliases so the Gemini extension accepts either `GEMINI_API_KEY` or `GOOGLE_API_KEY`. Legacy settings fields `openaiApiKey`, `geminiApiKey` and `claudeApiKey` SHALL remain usable as credential sources for the corresponding extension packages, and credentials stored in the credential center or environment SHALL continue to resolve without re-entry.

#### Scenario: Gemini fallback environment variable works
- **WHEN** only `GOOGLE_API_KEY` is configured (and `GEMINI_API_KEY` is absent)
- **THEN** the Gemini extension receives the credential under the required key name and can search

#### Scenario: Legacy saved key works after installing extension
- **WHEN** the user previously saved a key in `openaiApiKey`, `geminiApiKey` or `claudeApiKey`
- **AND** the matching extension is installed
- **THEN** the extension resolves and uses that credential without the user re-entering it

### Requirement: Existing users are auto-migrated on plugin upgrade
`lib/engine_migrations.json` SHALL include migration entries for `openai`, `gemini` and `claude` with the official package names, required credentials, legacy config field mappings and the release version (`movedIn`). The in-plugin updater SHALL auto-install each extension when upgrading across that version and the user has configured that engine's key.

#### Scenario: Upgrade with configured model key installs extension
- **WHEN** a 1.3.2 user with `OPENAI_API_KEY` or `openaiApiKey` configured upgrades through the plugin updater to the release containing these entries
- **THEN** `dsh-free-search-engine-openai` is installed automatically in the same profile
- **AND** the same applies to Gemini and Claude when their keys are configured

#### Scenario: Upgrade without configured key skips extension
- **WHEN** the user has no configured credential for one of the three engines
- **THEN** that extension is not auto-installed

### Requirement: Settings and MCP treat installed model extensions as paid explicit-only engines
When installed, the three extensions SHALL appear in settings as installable/installed engine extensions and in MCP through sibling `node_modules` or `MCP_EXTENSIONS_DIR`. The settings UI SHALL show them as model-built-in paid engines with explicit-only billing hints, and MCP `web_search` / `doctor` SHALL include them with their credential requirements and option environment variables.

#### Scenario: Settings displays installed model extension
- **WHEN** the OpenAI extension is installed
- **THEN** the settings engine list includes `openai` with its extension badge and explicit-only/billed hint
- **AND** its key can be managed through the extension credential UI

#### Scenario: MCP loads model extension from its directory
- **WHEN** `dsh-free-search-engine-claude` is present in the MCP sibling `node_modules` or `MCP_EXTENSIONS_DIR`
- **THEN** `dsh-free-search-mcp` discovers `claude`, includes it in schema enums and doctor, and passes `MCP_CLAUDE_MODEL` / `MCP_CLAUDE_BASE_URL` options to it
