# dsh-free-search-core

Host-agnostic core slice for `dsh-free-search` (Phase 1).

Current exports:

- `host-contract`: `HostAdapter` validation, capability list/matrix, credential helper, extension declaration parser
- `search-plan`: search mode resolution, fallback-chain planning, cooldown filtering
- `toolbox-meta`: toolbox mode/tool metadata

The DSH adapter imports these modules directly today; `lib/host_contract.js` and
`lib/toolbox_meta.js` are compatibility re-exports for the published package.
Later phases move the engine runtime, fetch, academic, image and quota layers
into this package as well.
