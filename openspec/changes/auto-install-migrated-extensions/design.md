## Context

See `proposal.md` for motivation. The current in-plugin upgrade (`updatePlugin()` in `lib/index.js`) runs `pnpm add dsh-free-search@latest` in the detected registry profile and reports the actually installed core version. Extension packages already have a safe installer (`lib/external_install.js`, `startInstall`) and a discovery/rescan path in `lib/index.js`, but the updater does not install extensions today. The old plugin process keeps running old code after `pnpm add`, so migration metadata must come from the newly installed package on disk rather than from the old in-memory build.

## Goals / Non-Goals

**Goals:**
- Ship a generic updater migration mechanism now with an empty manifest so later engine-moving releases only add manifest entries and extension packages.
- Keep the existing manual extension install/uninstall APIs and allowlist behavior intact.
- Make migration decisions testable as pure functions without spawning pnpm or touching a real profile.

**Non-Goals:**
- Do not move any additional engines out of core in this change.
- Do not add startup-time auto-install for users who jump directly from a version older than this generic updater to a future engine-moving release; that can be a later follow-up.
- Do not change MCP server install behavior (npx/installed packages are still explicit).

## Decisions

### Manifest lives in the core package as `lib/engine_migrations.json`

Add a JSON manifest included in the published package (`files` already includes `lib/`):

```json
{
  "version": 1,
  "migrations": [
    {
      "engine": "zhipu",
      "packageName": "dsh-free-search-engine-zhipu",
      "movedIn": "1.5.0",
      "requiresKey": ["ZHIPU_API_KEY"],
      "legacyConfigFields": { "ZHIPU_API_KEY": "zhipuApiKey" }
    }
  ]
}
```

The first release ships `{ "version": 1, "migrations": [] }`. A future release adds entries together with the extension package. The old updater reads the newly installed package's manifest after `pnpm add dsh-free-search@latest` succeeds, so the old build does not need to know future package names.

Alternative considered: hard-code a future mapping in the old version. Rejected because it forces old releases to predict future moves and does not compose across releases.

### Pure migration module

Create `lib/engine_migrations.js` exporting:
- manifest reading/validation for a package directory (missing file or invalid JSON yields no migrations and never throws during upgrade);
- validation of each entry (non-empty engine, `dsh-free-search-engine-` package prefix, valid npm package name, valid `movedIn` semver, non-empty `requiresKey`, string legacy field map);
- selection logic that filters entries by version transition, installed-package check, and credential probe.

Selection is async because credential lookup may read the credential center. It takes injected callbacks (`isInstalled`, `hasCredential`) so tests can cover all branches offline. Version comparison reuses the existing `compareVersions` semantics (or a small shared helper) so `movedIn` boundaries match update reporting.

### Trigger condition

A migration entry is selected only when:
1. `previousVersion` is null or `compareVersions(previousVersion, movedIn) < 0`;
2. `compareVersions(installedVersion, movedIn) >= 0`;
3. the extension package is not already installed in the target profile (`node_modules/<packageName>/package.json` exists check);
4. at least one credential in `requiresKey` resolves through the existing `resolveApiKey(env, legacyField, true)` path (credential center > settings legacy field > environment variable).

Only keyed engines are migrated, so at least one configured credential is the trigger the user asked for. Users with no key do not get a package they cannot use. Entries with missing/invalid fields are skipped rather than failing the upgrade.

### Auto-install execution and reporting

`updatePlugin()` keeps the existing core upgrade/version verification first. After reporting a successful core upgrade, it reads the new package's manifest and selects migrations. Each selected package is installed into `mode.profileDir` via the existing `startInstall` path so pnpm resolution, timeout, package-name validation and orphan restoration stay in one place. The updater does not call the extension `rescan` hook after installing: the old running core still treats those ids as built-ins, so discovery would report collisions; the new core discovers the extensions on the next restart.

The success response keeps existing fields and adds:

```json
{
  "extensions": {
    "installed": ["dsh-free-search-engine-zhipu"],
    "failed": [{ "engine": "zhipu", "packageName": "...", "code": "...", "message": "..." }],
    "skipped": [{ "engine": "...", "reason": "not-configured|already-installed|outside-version" }]
  }
}
```

The updater does not turn an extension install failure into an upgrade failure. The client stores this summary in `updateInfo` and shows a secondary line/toast indicating installed packages and any failures; existing `upgradeDone` message remains unchanged. Translation keys are added for en/zh/ru alongside the existing update strings.

### Security and idempotence

Manifest package names are validated against the official prefix and the existing npm name regex before passing to `startInstall`. No client input is accepted for package names. Version-boundary selection means once `previousVersion >= movedIn`, later upgrades skip the entry, so a user who uninstalls the extension is not overridden.

## Risks / Trade-offs

- **[Old updater coverage]** Users upgrading directly from a version without this generic updater to a future moving release will not get automatic installs. Mitigation: document that this change must ship in the immediately preceding minor release; a future startup reconciliation can be considered separately.
- **[Package availability / pnpm cooldown]** Extension packages must be published before or with the core release, and pnpm 11's `minimumReleaseAge` can block same-day installs. Mitigation: report per-package failure with the existing cooldown guidance and leave manual install available.
- **[Manifest tampering / bad entries]** A malformed new package manifest could inject unexpected package names. Mitigation: validate prefix, npm name format, version and credential fields; skip invalid entries; only install into the current profile.
- **[Long upgrade request for multiple extensions]** Sequential `pnpm add` calls can make the bridge request slow when many keys are configured. Mitigation: keep installs sequential with existing timeout and report partial results; future releases can batch if needed.

## Migration Plan

1. Ship the generic manifest reader/selector, upgrade wiring, UI feedback, tests and docs in the next minor release with an empty `lib/engine_migrations.json`.
2. In a later release that moves engines, add the extension packages, the `legacyConfigFields` mapping, and matching manifest entries; verify upgrade from the preceding minor version.
