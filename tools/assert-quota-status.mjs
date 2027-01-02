// Quota panel data layer: provider endpoints, normalization, caching and safe errors.
import assert from "node:assert/strict";
import fs from "node:fs";
import { QUOTA_PROVIDERS, QUOTA_CREDENTIAL_REFS, queryQuotaStatus, resetQuotaCache } from "../lib/quota_status.js";

let checks = 0;
const check = async (name, fn) => {
  await fn();
  checks += 1;
  console.log(`  ok  ${name}`);
};

const jsonResponse = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(data),
});

const keys = {
  serpapi: "serp-secret-key",
  searchapi: "searchapi-secret-key",
  serpbase: "serpbase-secret-key",
  tavily: "tavily-secret-key",
  firecrawl: "firecrawl-secret-key",
  you: "you-secret-key",
  linkup: "",
  parallel: "",
};

const bodies = {
  "serpapi.com": { plan_searches_left: 40, extra_credits: 2, total_searches_left: 42, searches_per_month: 250, this_month_usage: 208, plan_renewal_date: "2027-01-04", plan_name: "Developer", account_email: "hidden@example.test", api_key: "serp-secret-key" },
  "searchapi.io": { account: { remaining_searches: 5200, monthly_allowance: 10000, current_month_usage: 4800, remaining_credits: 0 }, api_usage: { searches_this_hour: 25, hourly_rate_limit: 2000 }, subscription: { period_end: "2027-01-04T00:00:00Z" } },
  "api.serpbase.dev": { status: 0, credits: 12345, permanent_credits: 10000, expiring_credits: 2345, expiring_expires_at: 1798761600 },
  "api.tavily.com": { key: { usage: 150, limit: 1000 }, account: { current_plan: "Bootstrap", plan_usage: 150, plan_limit: 1000, paygo_usage: 0, paygo_limit: 100 } },
  "api.firecrawl.dev": { success: true, data: { remainingCredits: 800, planCredits: 1000, billingPeriodEnd: "2027-01-31T23:59:59Z" } },
  "api.you.com": { data: { type: "account", attributes: { balance: 7189.245 } } },
  "api.linkup.so": { balance: 123.456 },
  "api.parallel.ai": { org_id: "org-1", credit_balance_cents: 1250, pending_debit_balance_cents: 125, will_invoice: false },
};

const fetchStub = (calls, overrides = {}) => async (url, init = {}) => {
  const host = new URL(url).host;
  calls.push({ url, host, method: init.method, headers: init.headers ?? {} });
  if (overrides[host]) return overrides[host](url, init);
  const body = bodies[host];
  if (!body) return jsonResponse({ error: "unexpected host" }, 500);
  return jsonResponse(body);
};

const resolveKeys = (source = keys) => async (provider) => source[provider.id] ?? "";

await check("configured providers are queried read-only and normalized; unconfigured ones are skipped", async () => {
  resetQuotaCache();
  const calls = [];
  const result = await queryQuotaStatus({ resolveKey: resolveKeys(), fetchImpl: fetchStub(calls), now: () => 1_800_000_000_000 });
  const byId = Object.fromEntries(result.engines.map((entry) => [entry.id, entry]));
  assert.equal(result.engines.length, QUOTA_PROVIDERS.length);
  for (const provider of QUOTA_PROVIDERS) {
    assert.match(provider.link, /^https:\/\//, `${provider.id} needs an official link`);
    assert.ok(["keyFree", "keyPaid", "optional"].includes(provider.cost), `${provider.id} needs a cost tier`);
    assert.ok(provider.field, `${provider.id} needs a writable credential field`);
    assert.equal(QUOTA_CREDENTIAL_REFS[provider.field], provider.env);
  }
  assert.deepEqual(byId.serpapi, {
    id: "serpapi", label: "SerpApi", status: "ok", field: "serpapiApiKey", cost: "keyFree", link: "https://serpapi.com",
    remaining: 42, limit: 250, used: 208,
    unit: "searches", resetAt: "2027-01-04", plan: "Developer", detail: "extra credits: 2",
    updatedAt: new Date(1_800_000_000_000).toISOString(),
  });
  assert.equal(byId.linkup.status, "unconfigured");
  assert.equal(byId.linkup.link, "https://app.linkup.so");
  assert.equal(byId.linkup.cost, "keyFree");
  assert.equal(byId.searchapi.remaining, 5200);
  assert.equal(byId.searchapi.limit, 10000);
  assert.equal(byId.searchapi.used, 4800);
  assert.match(byId.searchapi.detail, /hourly: 25 \/ 2000/);
  assert.equal(byId.serpbase.remaining, 12345);
  assert.equal(byId.serpbase.unit, "credits");
  assert.match(byId.serpbase.detail, /expiring: 2345 until \d{4}-\d{2}-\d{2}/);
  assert.equal(byId.tavily.remaining, 850);
  assert.equal(byId.tavily.limit, 1000);
  assert.match(byId.tavily.detail, /key: 150 \/ 1000/);
  assert.equal(byId.firecrawl.remaining, 800);
  assert.equal(byId.firecrawl.limit, 1000);
  assert.equal(byId.firecrawl.used, 200);
  assert.equal(byId.firecrawl.resetAt, "2027-01-31T23:59:59Z");
  assert.equal(byId.you.remaining, 71.89);
  assert.equal(byId.you.unit, "usd");
  assert.equal(byId.linkup.status, "unconfigured");
  assert.equal(byId.parallel.status, "unconfigured");
  assert.equal(byId.parallel.field, "PARALLEL_CLIENT_ID");
  assert.equal(byId.parallel.secondaryField, "PARALLEL_CLIENT_SECRET");
  assert.equal(QUOTA_CREDENTIAL_REFS.PARALLEL_CLIENT_SECRET, "PARALLEL_CLIENT_SECRET");
  assert.equal(calls.length, 6, "unconfigured Linkup and Parallel must not be requested");
  assert.ok(calls.every((call) => call.method === "GET"), "quota lookups are GET only");
  assert.ok(calls.some((call) => call.host === "serpapi.com" && call.url.includes("api_key=serp-secret-key")));
  assert.ok(calls.some((call) => call.host === "searchapi.io" && call.headers.Authorization === "Bearer searchapi-secret-key"));
  assert.ok(calls.some((call) => call.host === "api.serpbase.dev" && call.headers["X-API-Key"] === "serpbase-secret-key"));
  assert.ok(calls.some((call) => call.host === "api.you.com" && call.headers["X-API-Key"] === "you-secret-key"));
  const serialized = JSON.stringify(result);
  for (const secret of Object.values(keys).filter(Boolean)) {
    assert.equal(serialized.includes(secret), false, "quota response must not leak API keys");
  }
  assert.equal(serialized.includes("hidden@example.test"), false, "raw provider payloads are not passed through");

  resetQuotaCache();
  const singleCalls = [];
  const single = await queryQuotaStatus({ resolveKey: resolveKeys(), fetchImpl: fetchStub(singleCalls), now: () => 1_800_000_000_000, provider: "serpapi" });
  assert.equal(single.engines.length, 1, "a per-provider request returns only that engine");
  assert.equal(single.engines[0].id, "serpapi");
  assert.equal(singleCalls.length, 1, "a per-provider request only calls that provider endpoint");
});

await check("results are cached for five minutes, force bypasses cache, and a key change invalidates it", async () => {
  resetQuotaCache();
  const calls = [];
  let serpKey = "key-one";
  const onlySerp = (provider) => (provider.id === "serpapi" ? serpKey : "");
  const options = { resolveKey: onlySerp, fetchImpl: fetchStub(calls), now: () => 1_800_000_000_000 };
  await queryQuotaStatus(options);
  await queryQuotaStatus(options);
  assert.equal(calls.length, 1, "second lookup uses the in-memory cache");
  await queryQuotaStatus({ ...options, force: true });
  assert.equal(calls.length, 2, "force skips the cache");
  serpKey = "key-two";
  await queryQuotaStatus(options);
  assert.equal(calls.length, 3, "a changed key bypasses the old cache entry");
  resetQuotaCache();
  await queryQuotaStatus(options);
  assert.equal(calls.length, 4);
});

await check("provider errors stay safe and never include secrets", async () => {
  resetQuotaCache();
  const secret = "super-secret-token";
  const result = await queryQuotaStatus({
    resolveKey: async (provider) => (provider.id === "serpapi" ? secret : ""),
    fetchImpl: async (url) => {
      if (url.includes("serpapi.com")) return jsonResponse({ error: "bad key" }, 401);
      return jsonResponse({}, 500);
    },
    now: () => 1_800_000_000_000,
  });
  const serp = result.engines.find((entry) => entry.id === "serpapi");
  assert.equal(serp.status, "error");
  assert.equal(serp.error, "HTTP 401");
  assert.equal(JSON.stringify(result).includes(secret), false);

  resetQuotaCache();
  const invalid = await queryQuotaStatus({
    resolveKey: async (provider) => (provider.id === "tavily" ? "tvly-secret" : ""),
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => "not-json" }),
    now: () => 1_800_000_000_000,
  });
  const tavily = invalid.engines.find((entry) => entry.id === "tavily");
  assert.equal(tavily.status, "error");
  assert.equal(tavily.error, "invalid response");
});

await check("parallel uses Account API Bearer token for prepaid and invoiced accounts", async () => {
  resetQuotaCache();
  const calls = [];
  const token = "parallel-oauth-secret";
  const prepaid = await queryQuotaStatus({
    resolveKey: async (provider) => (provider.id === "parallel" ? token : ""),
    fetchImpl: fetchStub(calls),
    now: () => 1_800_000_000_000,
    provider: "parallel",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.parallel.ai/account/service/v1/balance");
  assert.equal(calls[0].headers.Authorization, `Bearer ${token}`);
  assert.equal(prepaid.engines[0].status, "ok");
  assert.equal(prepaid.engines[0].remaining, 11.25);
  assert.equal(prepaid.engines[0].unit, "usd");
  assert.equal(prepaid.engines[0].detail, "pending: $1.25");
  assert.equal(JSON.stringify(prepaid).includes(token), false);

  resetQuotaCache();
  const invoiced = await queryQuotaStatus({
    resolveKey: async (provider) => (provider.id === "parallel" ? token : ""),
    fetchImpl: fetchStub([], { "api.parallel.ai": () => jsonResponse({ org_id: "org-2", credit_balance_cents: 0, pending_debit_balance_cents: 0, will_invoice: true }) }),
    now: () => 1_800_000_000_000,
    provider: "parallel",
  });
  assert.equal(invoiced.engines[0].status, "ok");
  assert.equal(invoiced.engines[0].remaining, null);
  assert.equal(invoiced.engines[0].plan, "postpaid");
  assert.equal(invoiced.engines[0].detail, "invoiced billing");
});

await check("parallel exchanges client_id:client_secret via OAuth token endpoint and rejects bare oauth_client values", async () => {
  resetQuotaCache();
  const calls = [];
  const clientId = "oauth_client_demo";
  const clientSecret = "oauth_client_secret_demo";
  const exchangedToken = "exchanged-access-token";
  const result = await queryQuotaStatus({
    resolveKey: async (provider) => (provider.id === "parallel" ? `${clientId}:${clientSecret}` : ""),
    fetchImpl: async (url, init = {}) => {
      calls.push({ url, method: init.method, headers: init.headers ?? {}, body: init.body });
      if (url === "https://platform.parallel.ai/getServiceKeys/token") {
        return jsonResponse({ access_token: exchangedToken, token_type: "Bearer", expires_in: 3600 });
      }
      if (url === "https://api.parallel.ai/account/service/v1/balance") {
        return jsonResponse({ org_id: "org-3", credit_balance_cents: 500, pending_debit_balance_cents: 0, will_invoice: false });
      }
      return jsonResponse({ error: "unexpected" }, 500);
    },
    now: () => 1_800_000_000_000,
    provider: "parallel",
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.match(String(calls[0].body), /grant_type=client_credentials/);
  assert.match(String(calls[0].body), new RegExp(`client_id=${clientId}`));
  assert.match(String(calls[0].body), new RegExp(`client_secret=${clientSecret}`));
  assert.equal(calls[1].headers.Authorization, `Bearer ${exchangedToken}`);
  assert.equal(result.engines[0].status, "ok");
  assert.equal(result.engines[0].remaining, 5);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(clientSecret), false);
  assert.equal(serialized.includes(exchangedToken), false);

  resetQuotaCache();
  const bare = await queryQuotaStatus({
    resolveKey: async (provider) => (provider.id === "parallel" ? "oauth_client_secret_only" : ""),
    fetchImpl: async () => { throw new Error("must not call network for bare oauth client secret"); },
    now: () => 1_800_000_000_000,
    provider: "parallel",
  });
  assert.equal(bare.engines[0].status, "error");
  assert.equal(bare.engines[0].error, "need client_id:client_secret");
});

await check("the quota bridge route, client tab and API wiring exist", () => {
  const bridge = fs.readFileSync(new URL("../src/server/bridge.js", import.meta.url), "utf8");
  const index = fs.readFileSync(new URL("../src/server/index.js", import.meta.url), "utf8");
  const clientBridge = fs.readFileSync(new URL("../src/client/bridge.js", import.meta.url), "utf8");
  const activity = fs.readFileSync(new URL("../src/client/activity.js", import.meta.url), "utf8");
  const shared = fs.readFileSync(new URL("../src/client/activity_shared.js", import.meta.url), "utf8");
  const view = fs.readFileSync(new URL("../src/client/quota_view.js", import.meta.url), "utf8");
  const settings = fs.readFileSync(new URL("../src/client/settings.js", import.meta.url), "utf8");
  const styles = fs.readFileSync(new URL("../src/client/styles.js", import.meta.url), "utf8");
  assert.match(bridge, /BRIDGE_PREFIX\}\/quota/);
  assert.match(index, /queryQuotaStatus\(\{/);
  assert.match(index, /fetchImpl: proxyFetch/);
  assert.match(clientBridge, /async function bridgeQuota/);
  assert.match(clientBridge, /bridgeQuota/);
  assert.match(activity, /QuotaView/);
  assert.match(activity, /tab === "quota"/);
  assert.match(shared, /\{ id: "quota", label: t\.tabQuota \}/);
  assert.match(view, /bridgeQuota\(\{ force, provider: meta\.id \}\)/);
  assert.match(view, /quotaPlaceholders/);
  assert.match(view, /status: "loading"/);
  assert.match(view, /dsfs-quota-skeleton/);
  assert.match(clientBridge, /body\.provider = provider/);
  assert.match(index, /provider: typeof body\?\.provider === "string"/);
  assert.match(settings, /QuotaView/);
  assert.match(settings, /"data-dsh-tab": "quota"/);
  assert.match(settings, /id: "dshfs-anchor-quota"/);
  assert.match(view, /dsfs-quota-tag/);
  assert.match(view, /dsfs-quota-link/);
  assert.match(view, /dsfs-quota-inlineValue/);
  assert.match(view, /ok && !compact/);
  assert.match(settings, /compact: true/);
  assert.match(view, /ENGINE_COST_GROUPS\.find\(\(group\) => group\.id === entry\?\.cost\) \?\? engineCostGroup\(entry\?\.id\)/);
  assert.match(view, /target: "_blank"/);
  assert.match(view, /rel: "noopener noreferrer"/);
  assert.match(settings, /locale: activeUiLocale/);
  assert.match(activity, /locale: activeLive/);
  assert.match(view, /bridgeCredentialsSet\(field, value\)/);
  assert.match(view, /type: "password"/);
  assert.match(view, /dsfs-quota-keyInput/);
  assert.match(view, /dsfs-quota-keySave/);
  assert.match(view, /dsfs-quota-grid/);
  assert.match(styles, /\.dsfs-quotaSettings\{[^}]*max-width:none/);
  assert.match(styles, /\.dsfs-quotaSettings \.dsfs-quota-grid\{[^}]*flex-direction:row[^}]*flex-wrap:wrap[^}]*justify-content:flex-start/);
  assert.equal(/\.dsfs-quotaSettings \.dsfs-quota-keyRow\{margin-top:auto\}/.test(styles), false, "quota cards stay compact instead of stretching empty vertical space");
  assert.match(styles, /\.dsfs-quota-card\{[^}]*box-sizing:border-box/);
  assert.match(styles, /\.dsfs-quotaSettings \.dsfs-quota-card\{[^}]*height:84px;overflow:hidden/);
  assert.match(view, /compactError/);
  assert.match(view, /dsfs-quota-hasError/);
  assert.match(view, /!ok && entry\?\.status === "error" && !compact/);
  assert.match(view, /saveError && !compact/);
  assert.match(styles, /flex:0 0 calc\(\(100% - 20px\) \/ 3\)/);
  assert.match(styles, /flex-basis:calc\(\(100% - 10px\) \/ 2\)/);
  assert.match(styles, /flex-basis:100%;max-width:100%/);
  assert.match(view, /onSaved: \(\) => load\(true\)/);
  assert.match(bridge, /QUOTA_CREDENTIAL_REFS/);
  assert.match(bridge, /KEY_REF_MAP\[key\] \?\? QUOTA_CREDENTIAL_REFS\[key\]/);
});

console.log(`OK: ${checks} quota status checks passed`);
