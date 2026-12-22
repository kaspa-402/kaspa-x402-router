// FX pricing for the Base leg. The router pays the Kaspa gateway in KAS (USD-priced, floored at
// 0.5 KAS) and must collect enough USDC to cover that cost plus a margin. Base price =
//   max(serviceUSD, KAS_FLOOR × kasUsd) × (1 + MARGIN)
// The max() accounts for the gateway's 0.5-KAS floor making cheap services cost more than nominal.
//
// The KAS-USD rate comes from several independent sources. A quote is given only while at least
// PRICE_MIN_SOURCES (never fewer than two) of them are fresh and agree; otherwise the router refuses
// to quote. There is no built-in rate: a router that cannot see the market sells nothing.
const KAS_FLOOR = 0.5; // gateways' MIN_PRICE (0.5 KAS)

const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

// name → { url, parse(json) → USD per KAS }. The USDT pairs are taken as USD.
export const SOURCES = {
  "kaspa-api": { url: "https://api.kaspa.org/info/price", parse: (j) => num(j.price ?? j.priceUsd ?? j.usd) },
  kraken: { url: "https://api.kraken.com/0/public/Ticker?pair=KASUSD", parse: (j) => num(Object.values(j.result ?? {})[0]?.c?.[0]) },
  kucoin: { url: "https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=KAS-USDT", parse: (j) => num(j.data?.price) },
  mexc: { url: "https://api.mexc.com/api/v3/ticker/price?symbol=KASUSDT", parse: (j) => num(j.price) },
  gate: { url: "https://api.gateio.ws/api/v4/spot/tickers?currency_pair=KAS_USDT", parse: (j) => num(j[0]?.last) },
};
export const DEFAULT_SOURCES = ["kaspa-api", "kraken", "kucoin", "mexc"];

export class RateUnavailable extends Error {
  constructor(reason) { super(`KAS-USD rate unavailable: ${reason}`); this.name = "RateUnavailable"; this.reason = reason; }
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// opts: { sources: {name: {url, parse}}, fetchImpl, now, maxAgeMs, minSources, maxSpread, margin, timeoutMs }
export function createPricer(opts = {}) {
  const sources = opts.sources ?? Object.fromEntries(DEFAULT_SOURCES.map((n) => [n, SOURCES[n]]));
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const maxAgeMs = opts.maxAgeMs ?? 180_000;
  const minSources = Math.max(2, opts.minSources ?? 2); // one source alone is never enough
  const maxSpread = opts.maxSpread ?? 0.05;
  const margin = opts.margin ?? 0.2;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const last = {}; // name → { price, ts } of the source's last good answer

  async function refresh() {
    await Promise.all(Object.entries(sources).map(async ([name, s]) => {
      try {
        const r = await fetchImpl(s.url, { signal: AbortSignal.timeout(timeoutMs) });
        if (!r.ok) return;
        const p = s.parse(await r.json());
        if (p) last[name] = { price: p, ts: now() };
      } catch { /* the source keeps its last answer, which ages out */ }
    }));
    return state();
  }

  // Which sources count right now, and the rate they give. `rate` is the highest of the agreeing
  // sources (the router's cost rises with the rate, so the high one is the safe one to charge at);
  // `low` is the lowest of them (the most KAS a gateway may fairly ask for a USD price).
  function state() {
    const t = now();
    const fresh = Object.entries(last).filter(([, v]) => t - v.ts <= maxAgeMs).map(([name, v]) => ({ name, price: v.price, ageSec: Math.round((t - v.ts) / 1000) }));
    const base = { sources: fresh, minSources, maxAgeSec: maxAgeMs / 1000, maxSpread };
    if (fresh.length < minSources) {
      return { ...base, ok: false, reason: `${fresh.length} of ${Object.keys(sources).length} sources answered within ${maxAgeMs / 1000}s; ${minSources} are required` };
    }
    const mid = median(fresh.map((f) => f.price));
    const agree = fresh.filter((f) => Math.abs(f.price - mid) / mid <= maxSpread);
    if (agree.length < minSources) {
      return { ...base, ok: false, reason: `sources disagree by more than ${maxSpread * 100}%: ${fresh.map((f) => `${f.name} ${f.price}`).join(", ")}` };
    }
    const prices = agree.map((f) => f.price);
    return { ...base, ok: true, rate: Math.max(...prices), low: Math.min(...prices), used: agree.map((f) => f.name) };
  }

  function rate() {
    const s = state();
    if (!s.ok) throw new RateUnavailable(s.reason);
    return s;
  }

  // What the Kaspa gateway will charge for a service priced at `serviceUsd`, in USD.
  function costUsd(serviceUsd) {
    return Math.max(serviceUsd, KAS_FLOOR * rate().rate);
  }

  // Returns a "$X.XX" price string for a service whose Kaspa-side cost is `serviceUsd`. Throws
  // RateUnavailable when the rate is stale or the sources disagree.
  function priceUsd(serviceUsd) {
    const withMargin = costUsd(serviceUsd) * (1 + margin);
    const rounded = Math.ceil(withMargin * 100) / 100; // round up to the cent so we never undercharge
    return `$${rounded.toFixed(2)}`;
  }

  // The most KAS (in sompi) the router pays a gateway for that service: its USD cost at the lowest
  // agreeing rate, plus `slack` for the gateway's own rate being a little off ours.
  function maxSompi(serviceUsd, slack = 0.1) {
    const s = rate();
    const kas = Math.max(serviceUsd / s.low, KAS_FLOOR) * (1 + slack);
    return BigInt(Math.ceil(Number((kas * 1e8).toFixed(3)))); // toFixed: 0.55 KAS is not 55000000.00000001 sompi
  }

  function info() {
    const s = state();
    return { ok: s.ok, kasUsd: s.ok ? s.rate : null, reason: s.ok ? undefined : s.reason, margin, kasFloor: KAS_FLOOR, sources: s.sources, minSources: s.minSources, maxAgeSec: s.maxAgeSec, maxSpread: s.maxSpread };
  }

  return { refresh, state, rate, costUsd, priceUsd, maxSompi, info };
}

// The router's own pricer, configured from the environment on first use (server.mjs loads its env
// file after its imports, so nothing is read at import time).
let _pricer;
function pricer() {
  if (!_pricer) {
    const names = (process.env.PRICE_SOURCES || DEFAULT_SOURCES.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
    const unknown = names.filter((n) => !SOURCES[n]);
    if (unknown.length) throw new Error(`unknown PRICE_SOURCES: ${unknown.join(", ")} (known: ${Object.keys(SOURCES).join(", ")})`);
    if (new Set(names).size < 2) throw new Error("PRICE_SOURCES must name at least two different sources");
    _pricer = createPricer({
      sources: Object.fromEntries(names.map((n) => [n, SOURCES[n]])),
      maxAgeMs: Number(process.env.PRICE_MAX_AGE_SEC ?? "180") * 1000,
      minSources: Number(process.env.PRICE_MIN_SOURCES ?? "2"),
      maxSpread: Number(process.env.PRICE_MAX_SPREAD ?? "0.05"),
      margin: Number(process.env.MARGIN ?? "0.20"), // router spread over cost
    });
  }
  return _pricer;
}

export const refreshRate = () => pricer().refresh();
export const rateInfo = () => pricer().info();
export const rateState = () => pricer().state();
export const costUsd = (serviceUsd) => pricer().costUsd(serviceUsd);
export const priceUsd = (serviceUsd) => pricer().priceUsd(serviceUsd);
export const maxSompi = (serviceUsd) => pricer().maxSompi(serviceUsd);
