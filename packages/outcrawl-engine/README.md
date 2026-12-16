# Outcrawl engine extension

Optional external engine for dsh-free-search.

## Install

`sh
dsh plugin --profile web add dsh-free-search dsh-free-search-engine-outcrawl
`

Requires OUTCRAWL_API_KEY in the environment or the credentials center. Time filtering: not supported.

## Uninstall

`sh
dsh plugin --profile web remove dsh-free-search-engine-outcrawl
`

After uninstall, the outcrawl engine disappears from the engine list.
