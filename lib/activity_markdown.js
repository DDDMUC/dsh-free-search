// Pure Markdown export for one search activity record.
export function activityMarkdown(record) {
  const query = String(record?.query ?? "").trim() || "(empty query)";
  const lines = [`# ${query}`, ""];
  lines.push(`- Time: ${new Date(Number(record?.startedAt) || Date.now()).toISOString()}`);
  lines.push(`- Results: ${Number(record?.totalResults) || 0}`);
  lines.push(`- Cache: ${record?.cache === "hit" ? "hit" : "miss"}`);
  const engines = Array.isArray(record?.engines) ? record.engines : [];
  if (engines.length > 0) {
    lines.push("", "## Engines", "");
    for (const engine of engines) {
      const id = String(engine?.id ?? "");
      const status = String(engine?.status ?? "");
      const count = Number(engine?.count) > 0 ? ` (${engine.count})` : "";
      lines.push(`- ${id}: ${status}${count}`);
    }
  }
  const sources = Array.isArray(record?.sources) ? record.sources : [];
  if (sources.length > 0) {
    lines.push("", "## Sources", "");
    sources.forEach((source, index) => {
      const title = String(source?.title ?? source?.url ?? "")
        .replace(/[\r\n]+/g, " ")
        .replace(/([\\\[\]])/g, "\\$1")
        .trim() || "source";
      const url = String(source?.url ?? "");
      const host = source?.host ? ` — ${source.host}` : "";
      const via = Array.isArray(source?.engines) && source.engines.length > 0 ? ` — ${source.engines.join(", ")}` : "";
      lines.push(`${index + 1}. [${title}](${url})${host}${via}`);
    });
  }
  lines.push("");
  return lines.join("\n");
}
