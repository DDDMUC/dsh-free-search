// Query the npm registry for the latest published version of a package.
// Network failures return null so callers can keep the settings page usable.
export function npmPackageLatestUrl(packageName) {
  return `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`;
}

export async function fetchPackageLatestVersion(packageName, {
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = 10000,
} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  try {
    const response = await fetchImpl(npmPackageLatestUrl(packageName), {
      headers: { accept: "application/json", "user-agent": "deepseek-harness/free-search" },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    return typeof data?.version === "string" && data.version.trim() !== "" ? data.version.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
