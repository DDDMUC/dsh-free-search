# Deep research method

1. **Plan before searching.** Split the topic into 3–6 non-overlapping sub-questions: different objects, time ranges, or angles. Write them down before touching a search tool.
2. **Search broadly, then narrow.** Use `web_search` for discovery. Prefer primary sources (official docs, filings, papers, first-party posts) over aggregators. Search again when a sub-question is still open; do not repeat the same query.
3. **Read the pages, not just snippets.** Use `web_fetch` on the strongest candidates. Capture the specific fact, number, date or quote that answers a sub-question; note the URL.
4. **Cross-check.** A claim that matters should have two independent sources or one authoritative primary source. When sources disagree, say so and give both numbers instead of picking one silently.
5. **Use subagents for breadth.** If a `subagent` tool is available, dispatch one subagent per sub-question in parallel. A subagent only gathers evidence and returns a short brief with URLs; it must not write the final report. Wait for every subagent to return before synthesizing.
6. **Fill gaps in rounds.** After a round, list what is still unknown or weakly supported, then research only those gaps. Stop when the remaining gaps are minor or the round budget is exhausted.
7. **Write one cited report.** Structure: short answer first, then the evidence by sub-question, then caveats. Cite claims inline as Markdown links `[source](url)`. End with a `## Sources` list. Do not invent URLs or facts; if something could not be verified, say so.
8. **Match the topic's language.** Write the report in the language of the topic or the user's question.
