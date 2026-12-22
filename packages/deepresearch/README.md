# dsh-free-search-research-deepresearch

Optional deep research extension for [dsh-free-search](https://github.com/DDDMUC/dsh-free-search).

Install it from **Settings → Plugins → Free Search → Extensions**. It is not a
DSH plugin: it is a package that free-search discovers through the
`dsh.freeResearch` marker and exposes as the `deep_research` tool.

## What it does

- Plans 3–6 non-overlapping sub-questions.
- Searches and reads sources with the host's own tools (`web_search`,
  `web_fetch`).
- Dispatches one subagent per sub-question when the host offers subagents, and
  waits for all of them before writing.
- Cross-checks claims and writes one Markdown report with inline citations.
- free-search saves the full report to `~/.dsh/free-search-reports/` and returns
  a bounded summary, the path and the source list.

The research loop runs in a normal DSH session created through the host's
`sessionController` / `workspaceRegistry`, using the host's model. No external
research API or model is involved.

## Configuration

The three settings live in free-search's Extensions section:

| Setting | Default | Meaning |
|---|---|---|
| Timeout per run | 60 min | Total ceiling for one `deep_research` call; decimals allowed, minimum 1 min; 0 = no limit |
| Max parallel subagents | 4 | 0–8; concurrency cap, not total call count; 0 means the main research session searches by itself |
| Report directory | `~/.dsh/free-search-reports` | Where the full Markdown report is written |

## Package contract

```json
"dsh": { "freeResearch": "./lib/provider.js" }
```

```js
export const freeResearchProvider = {
  apiVersion: 1,
  id: "deepresearch",
  label: { zh: "深度研究", en: "Deep Research" },
  async research({ query, rounds, host, signal }) {
    const { text, sessionId } = await host.run({
      prompt,
      waitChildren: true,
      signal,
    });
    return { report: text, sources, sessionId };
  },
};
```

`host` is provided by free-search:

- `host.run({ prompt, waitChildren, signal })` → `{ text, sessionId, workspaceId }`
- `host.subagents` — the configured subagent ceiling
- `host.close()` — release the event listener (called by free-search)

## License

[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE)
