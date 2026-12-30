# dsh-free-search-engine-specstream

Optional SpecStream Search API extension for [dsh-free-search](https://github.com/DDDMUC/dsh-free-search).

## Install

```sh
dsh plugin --profile web add dsh-free-search-engine-specstream
```

## Credential

Set `SPECSTREAM_API_KEY` in the DSH credential center, plugin settings, or environment.

Because SpecStream is billed per search, this extension is marked `explicitOnly: true` and stays out of automatic routing unless explicitly selected.
