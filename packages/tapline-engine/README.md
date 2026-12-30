# dsh-free-search-engine-tapline

Optional Tapline Brave Search API extension for [dsh-free-search](https://github.com/DDDMUC/dsh-free-search).

## Install

```sh
dsh plugin --profile web add dsh-free-search-engine-tapline
```

## Credential

Set `TAPLINE_API_KEY` in the DSH credential center, plugin settings, or environment.

Because Tapline is billed per call, this extension is marked `explicitOnly: true` and stays out of automatic routing unless explicitly selected.
