## Purpose

Define how a plugin-internal upgrade automatically installs extensions for engines that were moved out of core in the new version when the user has already configured credentials for those engines, so those users keep the engine without a manual reinstall step.

## ADDED Requirements

### Requirement: Core package carries an engine migration manifest
The core package SHALL provide a machine-readable migration manifest at `lib/engine_migrations.json` with a schema version and a list of migrations. Each migration entry SHALL declare the moved engine id, the official `dsh-free-search-engine-` extension package name, the core version in which the engine moved (`movedIn`), the required credential environment variable names, and the legacy config field mapping for those credentials. The manifest SHALL be valid even when no engines moved in that release (an empty list).

#### Scenario: A future release declares a moved engine
- **WHEN** a release moves an engine out of core
- **THEN** its manifest contains an entry with the engine id, the extension package name, the `movedIn` version, credential environment variable names, and legacy config field mappings

#### Scenario: The generic release has no moved engines yet
- **WHEN** the generic migration release is installed before any new engine move
- **THEN** `lib/engine_migrations.json` is valid and lists zero migrations
- **AND** a plugin-internal upgrade installs no extension packages

### Requirement: In-plugin upgrade auto-installs extensions for configured engines
When a plugin-internal upgrade succeeds from a previous version to a new version, the updater SHALL read the migration manifest from the newly installed core package and automatically install each migrated extension when all of the following hold: the upgrade crosses the migration's `movedIn` version (`previous < movedIn <= installed`), the extension is not already installed in the target profile, and the user has configured at least one required credential for that engine.

#### Scenario: User has a configured key and crosses the moved-in version
- **WHEN** the installed core is upgraded from a version older than `movedIn` to a version at or newer than `movedIn`
- **AND** the user has the engine's credential configured in the credential center, a legacy settings field, or the corresponding environment variable
- **AND** the extension package is not already installed in the profile
- **THEN** the updater installs the matching extension package into the same profile automatically

#### Scenario: User never configured the credential
- **WHEN** the upgrade crosses the moved-in version but the user has not configured any required credential for the engine
- **THEN** the updater does not install that extension package

#### Scenario: Extension is already installed
- **WHEN** the extension package is already present in the profile
- **THEN** the updater does not reinstall it

#### Scenario: Upgrade does not cross the moved-in boundary
- **WHEN** the previous and installed versions are both older than `movedIn`, or both already at or newer than `movedIn`
- **THEN** the updater does not auto-install that extension package

### Requirement: Auto-install never repeats after the migration has passed
Automatic installation SHALL trigger only on the version transition that crosses `movedIn`. If a user later removes an auto-installed or manually installed extension while keeping the credential, subsequent upgrades SHALL NOT reinstall it.

#### Scenario: User removes extension after migration
- **WHEN** the user uninstalls a migrated extension after already running a version at or newer than `movedIn`
- **AND** later upgrades within versions at or newer than `movedIn`
- **THEN** the updater does not reinstall the removed extension

### Requirement: Partial extension install failures do not fail the core upgrade
The updater SHALL treat the core upgrade as successful once the new core package is installed and verified. Each automatic extension install SHALL report success or failure independently in the upgrade result, and a failed extension install SHALL leave the user able to retry from the extensions area.

#### Scenario: Extension install fails
- **WHEN** the core package upgraded successfully but installing a matching extension package fails
- **THEN** the upgrade response remains successful for the core upgrade
- **AND** the response includes the failed extension package and an error message
- **AND** other selected extension packages remain eligible to install

### Requirement: Upgrade result communicates extension migration outcomes
The plugin-internal upgrade response SHALL include the list of automatically installed extensions and any failed extension installs. The settings UI SHALL surface that extensions were installed or that some failed, while keeping the existing upgraded-version message.

#### Scenario: Extensions were auto-installed
- **WHEN** an upgrade auto-installs one or more extension packages successfully
- **THEN** the upgrade response includes those packages and the settings UI indicates they were installed

#### Scenario: One extension failed to install
- **WHEN** an upgrade auto-installs multiple extensions and one fails
- **THEN** the upgrade response reports the installed and failed packages and the settings UI shows a warning that the failed extension needs manual installation

### Requirement: Auto-install is restricted to trusted official packages and the target profile
The updater SHALL install only package names declared in the migration manifest that use the official `dsh-free-search-engine-` prefix and pass the existing valid npm package name check. It SHALL install only into the profile being upgraded and SHALL NOT accept client-supplied package names.

#### Scenario: Malformed or foreign package name
- **WHEN** a migration manifest contains an invalid package name or one outside the official engine extension prefix
- **THEN** the updater ignores that migration entry and installs nothing for it

### Requirement: Old credentials remain usable after automatic migration
After auto-installing a migrated extension, the previous credential (credential center entry, legacy settings field, or environment variable) SHALL continue to authenticate the extension without the user re-entering the key.

#### Scenario: Legacy settings field continues to work
- **WHEN** a user had the engine key in the legacy settings field before upgrading
- **AND** the extension is auto-installed
- **THEN** the extension resolves the credential for that engine using the legacy field mapping without requiring a new key entry
