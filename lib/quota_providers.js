// Shared quota provider metadata (browser-safe: no Node imports).
// Keep in sync with query implementations in lib/quota_status.js.
export const QUOTA_PROVIDERS = Object.freeze([
  Object.freeze({ id: "serpapi", label: "SerpApi", env: "SERPAPI_API_KEY", settings: "serpapiApiKey", field: "serpapiApiKey", cost: "keyFree", link: "https://serpapi.com" }),
  Object.freeze({ id: "searchapi", label: "SearchApi", env: "SEARCHAPI_API_KEY", settings: "searchapiApiKey", field: "searchapiApiKey", cost: "keyFree", link: "https://www.searchapi.io" }),
  Object.freeze({ id: "serpbase", label: "SerpBase", env: "SERPBASE_API_KEY", settings: "serpbaseApiKey", field: "serpbaseApiKey", cost: "keyFree", link: "https://serpbase.dev" }),
  Object.freeze({ id: "tavily", label: "Tavily", env: "TAVILY_API_KEY", settings: "tavilyApiKey", field: "tavilyApiKey", cost: "optional", link: "https://app.tavily.com/home" }),
  Object.freeze({ id: "firecrawl", label: "Firecrawl", env: "FIRECRAWL_API_KEY", settings: "firecrawlApiKey", field: "firecrawlApiKey", cost: "optional", link: "https://www.firecrawl.dev" }),
  Object.freeze({ id: "you", label: "You.com", env: "YDC_API_KEY", settings: "youcomApiKey", field: "youcomApiKey", cost: "optional", link: "https://you.com/platform/api-keys" }),
  Object.freeze({ id: "linkup", label: "Linkup", env: "LINKUP_API_KEY", settings: null, field: "LINKUP_API_KEY", cost: "keyFree", link: "https://app.linkup.so" }),
  Object.freeze({ id: "parallel", label: "Parallel (OAuth)", env: "PARALLEL_CLIENT_ID", settings: null, field: "PARALLEL_CLIENT_ID", secondaryField: "PARALLEL_CLIENT_SECRET", cost: "optional", link: "https://platform.parallel.ai/settings" }),
]);

export const QUOTA_CREDENTIAL_REFS = Object.freeze(
  Object.fromEntries(
    QUOTA_PROVIDERS.flatMap((provider) => {
      const pairs = [[provider.field, provider.env]];
      if (provider.secondaryField) pairs.push([provider.secondaryField, provider.secondaryField]);
      return pairs;
    }),
  ),
);
