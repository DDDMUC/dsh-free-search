// Read-only quota/billing lookups for the right-sidebar Quota tab.
// Only official account/usage endpoints are called; API keys never appear in
// the returned payloads or error messages.
import { createHash } from "node:crypto";

export const QUOTA_CACHE_TTL_MS = 5 * 60 * 1000;
const QUOTA_TIMEOUT_MS = 12000;

const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const safeError = (error) => {
  const message = String(error?.message ?? error ?? "");
  if (
    /^HTTP \d+$/.test(message)
    || message === "invalid response"
    || message === "timeout"
    || message === "network error"
    || message === "need client_id:client_secret"
  ) {
    return message;
  }
  return "request failed";
};

async function requestJson(fetchImpl, url, headers = {}, options = {}) {
  if (typeof fetchImpl !== "function") throw new Error("network error");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUOTA_TIMEOUT_MS);
  const method = options.method ?? "GET";
  try {
    const response = await fetchImpl(url, {
      method,
      headers: { Accept: "application/json", "User-Agent": "deepseek-harness/free-search", ...headers },
      ...(options.body !== undefined ? { body: options.body } : {}),
      redirect: "error",
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("invalid response");
    }
  } catch (error) {
    if (error?.name === "AbortError" || controller.signal.aborted) throw new Error("timeout");
    const message = String(error?.message ?? error);
    if (/^HTTP \d+$/.test(message) || message === "invalid response") throw new Error(message);
    throw new Error("network error");
  } finally {
    clearTimeout(timer);
  }
}

async function querySerpApi(key, fetchImpl) {
  const data = await requestJson(fetchImpl, `https://serpapi.com/account.json?api_key=${encodeURIComponent(key)}`);
  if (![data?.total_searches_left, data?.plan_searches_left, data?.searches_per_month].some((value) => toNumber(value) !== null)) {
    throw new Error("invalid response");
  }
  const planLeft = toNumber(data.plan_searches_left);
  const extra = toNumber(data.extra_credits);
  const remaining = toNumber(data.total_searches_left) ?? Math.max(0, (planLeft ?? 0) + (extra ?? 0));
  const limit = toNumber(data.searches_per_month);
  const used = toNumber(data.this_month_usage);
  const detail = extra && extra > 0 ? `extra credits: ${extra}` : null;
  return {
    remaining,
    limit,
    used,
    unit: "searches",
    resetAt: typeof data.plan_renewal_date === "string" ? data.plan_renewal_date : null,
    plan: typeof data.plan_name === "string" ? data.plan_name : null,
    detail,
  };
}

async function querySearchApi(key, fetchImpl) {
  const data = await requestJson(fetchImpl, "https://searchapi.io/api/v1/me", { Authorization: `Bearer ${key}` });
  const account = data?.account;
  const remaining = toNumber(account?.remaining_searches);
  if (remaining === null) throw new Error("invalid response");
  const limit = toNumber(account?.monthly_allowance);
  const used = toNumber(account?.current_month_usage);
  const hourlyUsed = toNumber(data?.api_usage?.searches_this_hour);
  const hourlyLimit = toNumber(data?.api_usage?.hourly_rate_limit);
  const parts = [];
  const extra = toNumber(account?.remaining_credits);
  if (extra && extra > 0) parts.push(`extra credits: ${extra}`);
  if (hourlyLimit !== null) parts.push(`hourly: ${hourlyUsed ?? 0} / ${hourlyLimit}`);
  return {
    remaining,
    limit,
    used,
    unit: "searches",
    resetAt: typeof data?.subscription?.period_end === "string" ? data.subscription.period_end : null,
    plan: null,
    detail: parts.length > 0 ? parts.join(" · ") : null,
  };
}

async function querySerpBase(key, fetchImpl) {
  const data = await requestJson(fetchImpl, "https://api.serpbase.dev/account/credits", { "X-API-Key": key });
  if (data?.status !== undefined && Number(data.status) !== 0) throw new Error("request failed");
  const remaining = toNumber(data?.credits);
  if (remaining === null) throw new Error("invalid response");
  const expiring = toNumber(data?.expiring_credits);
  let detail = null;
  if (expiring && expiring > 0) {
    const until = toNumber(data?.expiring_expires_at);
    detail = `expiring: ${expiring}${until && until > 0 ? ` until ${new Date(until * 1000).toISOString().slice(0, 10)}` : ""}`;
  }
  return { remaining, limit: null, used: null, unit: "credits", resetAt: null, plan: null, detail };
}

async function queryTavily(key, fetchImpl) {
  const data = await requestJson(fetchImpl, "https://api.tavily.com/usage", { Authorization: `Bearer ${key}` });
  const account = data?.account;
  const planLimit = toNumber(account?.plan_limit);
  const planUsage = toNumber(account?.plan_usage);
  if (planLimit === null && planUsage === null) throw new Error("invalid response");
  const remaining = planLimit !== null ? Math.max(0, planLimit - (planUsage ?? 0)) : null;
  const parts = [];
  const keyUsage = toNumber(data?.key?.usage);
  const keyLimit = toNumber(data?.key?.limit);
  if (keyUsage !== null || keyLimit !== null) {
    parts.push(`key: ${keyUsage ?? 0} / ${keyLimit === null ? "∞" : keyLimit}`);
  }
  const paygoLimit = toNumber(account?.paygo_limit);
  if (paygoLimit !== null) {
    parts.push(`paygo: ${toNumber(account?.paygo_usage) ?? 0} / ${paygoLimit}`);
  }
  return {
    remaining,
    limit: planLimit,
    used: planUsage,
    unit: "credits",
    resetAt: null,
    plan: typeof account?.current_plan === "string" ? account.current_plan : null,
    detail: parts.length > 0 ? parts.join(" · ") : null,
  };
}

async function queryFirecrawl(key, fetchImpl) {
  const data = await requestJson(fetchImpl, "https://api.firecrawl.dev/v2/team/credit-usage", { Authorization: `Bearer ${key}` });
  const payload = data?.data ?? data;
  const remaining = toNumber(payload?.remainingCredits ?? payload?.remaining_credits);
  if (remaining === null) throw new Error("invalid response");
  const limit = toNumber(payload?.planCredits ?? payload?.plan_credits);
  const used = limit !== null && remaining <= limit ? limit - remaining : null;
  const resetAt = payload?.billingPeriodEnd ?? payload?.billing_period_end ?? null;
  return {
    remaining,
    limit,
    used,
    unit: "credits",
    resetAt: typeof resetAt === "string" ? resetAt : null,
    plan: null,
    detail: null,
  };
}

async function queryYou(key, fetchImpl) {
  const data = await requestJson(fetchImpl, "https://api.you.com/v1/billing/account_balance", { "X-API-Key": key });
  const cents = toNumber(data?.data?.attributes?.balance);
  if (cents === null) throw new Error("invalid response");
  return { remaining: Math.round(cents) / 100, limit: null, used: null, unit: "usd", resetAt: null, plan: null, detail: null };
}

async function queryLinkup(key, fetchImpl) {
  const data = await requestJson(fetchImpl, "https://api.linkup.so/v1/credits/balance", { Authorization: `Bearer ${key}` });
  const remaining = toNumber(data?.balance);
  if (remaining === null) throw new Error("invalid response");
  return { remaining, limit: null, used: null, unit: "usd", resetAt: null, plan: null, detail: null };
}

const PARALLEL_TOKEN_URL = "https://platform.parallel.ai/getServiceKeys/token";
const PARALLEL_BALANCE_URL = "https://api.parallel.ai/account/service/v1/balance";

async function queryParallel(credential, fetchImpl) {
  let accessToken = credential;
  // Support OAuth Client Credentials formatted as `client_id:client_secret`.
  const colon = credential.indexOf(":");
  if (colon > 0 && colon < credential.length - 1) {
    const clientId = credential.slice(0, colon).trim();
    const clientSecret = credential.slice(colon + 1).trim();
    if (!clientId || !clientSecret) throw new Error("need client_id:client_secret");
    const tokenBody = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }).toString();
    const tokenData = await requestJson(
      fetchImpl,
      PARALLEL_TOKEN_URL,
      { "Content-Type": "application/x-www-form-urlencoded" },
      { method: "POST", body: tokenBody },
    );
    const exchanged = typeof tokenData?.access_token === "string" ? tokenData.access_token.trim() : "";
    if (!exchanged) throw new Error("invalid response");
    accessToken = exchanged;
  } else if (/^oauth_client_(?:secret_)?/i.test(credential)) {
    throw new Error("need client_id:client_secret");
  }
  const data = await requestJson(fetchImpl, PARALLEL_BALANCE_URL, { Authorization: `Bearer ${accessToken}` });
  if (data?.will_invoice === true) {
    return { remaining: null, limit: null, used: null, unit: "usd", resetAt: null, plan: "postpaid", detail: "invoiced billing" };
  }
  const creditCents = toNumber(data?.credit_balance_cents);
  if (creditCents === null) throw new Error("invalid response");
  const pendingCents = toNumber(data?.pending_debit_balance_cents);
  const effectivePending = pendingCents !== null && pendingCents > 0 ? pendingCents : 0;
  const remaining = Math.round(creditCents - effectivePending) / 100;
  const detail = effectivePending > 0 ? `pending: $${(Math.round(effectivePending) / 100).toFixed(2)}` : null;
  return { remaining, limit: null, used: null, unit: "usd", resetAt: null, plan: null, detail };
}

import { QUOTA_PROVIDERS as QUOTA_PROVIDER_META, QUOTA_CREDENTIAL_REFS } from "./quota_providers.js";

const QUOTA_QUERIES = {
  serpapi: querySerpApi,
  searchapi: querySearchApi,
  serpbase: querySerpBase,
  tavily: queryTavily,
  firecrawl: queryFirecrawl,
  you: queryYou,
  linkup: queryLinkup,
  parallel: queryParallel,
};

export const QUOTA_PROVIDERS = Object.freeze(
  QUOTA_PROVIDER_META.map((provider) => Object.freeze({ ...provider, query: QUOTA_QUERIES[provider.id] })),
);

export { QUOTA_CREDENTIAL_REFS };

const quotaCache = new Map();

export function resetQuotaCache() {
  quotaCache.clear();
}

async function queryOne(provider, resolveKey, fetchImpl, force, now) {
  let key = "";
  try {
    key = String((await resolveKey?.(provider)) ?? "").trim();
  } catch {
    key = "";
  }
  const base = {
    id: provider.id,
    label: provider.label,
    field: provider.field,
    ...(provider.secondaryField ? { secondaryField: provider.secondaryField } : {}),
    cost: provider.cost,
    link: provider.link,
  };
  if (!key) return { ...base, status: "unconfigured" };
  const fingerprint = createHash("sha256").update(key).digest("hex").slice(0, 16);
  const nowMs = now();
  if (!force) {
    const cached = quotaCache.get(provider.id);
    if (cached && cached.fingerprint === fingerprint && nowMs - cached.at < QUOTA_CACHE_TTL_MS) return cached.value;
  }
  try {
    const value = await provider.query(key, fetchImpl);
    const result = { ...base, status: "ok", ...value, updatedAt: new Date(nowMs).toISOString() };
    quotaCache.set(provider.id, { fingerprint, at: nowMs, value: result });
    return result;
  } catch (error) {
    return { ...base, status: "error", error: safeError(error), updatedAt: new Date(nowMs).toISOString() };
  }
}

export async function queryQuotaStatus({
  resolveKey,
  fetchImpl = globalThis.fetch,
  force = false,
  now = Date.now,
  provider = "",
} = {}) {
  const requested = typeof provider === "string" ? provider.trim().toLowerCase() : "";
  const selected = requested
    ? QUOTA_PROVIDERS.filter((entry) => entry.id === requested)
    : QUOTA_PROVIDERS;
  const engines = await Promise.all(
    selected.map((entry) => queryOne(entry, resolveKey, fetchImpl, force, now)),
  );
  return { engines, checkedAt: new Date(now()).toISOString() };
}
