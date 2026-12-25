// Whitelist of Kaspa x402 services the router will proxy to, with each service's USD price
// (the gateways are USD-priced, floored at 0.5 KAS). Client calls /call?service=<id>&<params>.
// Whitelisted (not arbitrary URLs) to avoid SSRF and to only front our own services.
export const SERVICES = {
  exposure: { url: "https://kaspa-402-exposure.kaspadev.workers.dev/exact", usd: 0.10 }, // ?address=kaspa:...
  cluster: { url: "https://kaspa-402-cluster.kaspadev.workers.dev/exact", usd: 0.15 }, // ?address=kaspa:...
  ghost: { url: "https://kaspa-402-ghost.kaspadev.workers.dev/exact", usd: 0.10 }, // ?target=kaspa:... | txid
  ask: { url: "https://kaspa-402-ask.kaspadev.workers.dev/exact", usd: 0.03 }, // ?q=...
  research: { url: "https://kaspa-402-research.kaspadev.workers.dev/exact", usd: 0.10 }, // ?asset=krc20:NACHO
  redteam: { url: "https://kaspa-402-redteam.kaspadev.workers.dev/exact", usd: 0.20 }, // ?scriptHex=...
  reserve: { url: "https://kaspa-402-reserve.kaspadev.workers.dev/exact", usd: 0.15 }, // ?covenantAddress=kaspa:...
};

export const DEFAULT_USD = 0.2; // fallback price for an unrecognized service id

// Corridor #2 (outbound): Base x402 services the router will pay for on a Kaspa agent's behalf.
// Whitelisted so a Kaspa caller can't make the router pay an arbitrary/expensive Base URL.
// `usd` is the Base service's price — the collect gateway must charge KAS covering this + margin.
export const BASE_TARGETS = {
  // `usd` is the price the router will pay at most; `probe` is an example input for the free check
  // (target-health.mjs), sent unpaid. POST targets take their input as ?body=<json>.
  // CoinGecko on-chain token price (GET, Base mainnet). {contract} is a path param, validated
  // against pathParams and substituted into the FIXED host/path — a caller can only fill the token
  // address, never redirect the request elsewhere. Extra flags (include_24hr_vol, …) ride as query.
  coingecko: {
    url: "https://pro-api.coingecko.com/api/v3/x402/onchain/simple/networks/base/token_price/{contract}",
    usd: 0.01,
    pathParams: { contract: /^0x[0-9a-fA-F]{40}$/ },
    probe: { contract: "0x4200000000000000000000000000000000000006" },
  },
  exa: { url: "https://api.exa.ai/contents", method: "POST", usd: 0.001, probe: { body: { urls: ["https://example.com"] } } },
  thegraph: {
    url: "https://gateway.thegraph.com/api/x402/subgraphs/id/{subgraph_id}", method: "POST", usd: 0.01,
    pathParams: { subgraph_id: /^[A-Za-z0-9]{20,80}$/ },
    probe: { subgraph_id: "5zvR82QoaXYFyDEKLZ9t6v9adgnptxYpKpSbxtgVENFV", body: { query: "{ _meta { block { number } } }" } },
  },
  parallel: { url: "https://parallelmpp.dev/api/search", method: "POST", usd: 0.01, probe: { body: { query: "ping" } } },
  perplexity: { url: "https://pplx.x402.paysponge.com/search", method: "POST", usd: 0.01, probe: { body: { query: "ping" } } },
  // Taken out on 2026-12-25, each after real paid calls that returned nothing: tripadvisor (403 from
  // its own backend), alchemy (500 "Internal error"), deepgram (offers only the "upto" scheme, which
  // the router does not speak). A target comes back only after a paid call to it has been served.
};

// The targets this router offers. The test target (src/echo-target.mjs) is among them only while
// ECHO_URL is set, which it is not in production: a paying customer has no use for an echo.
export function outboundTargets(env = process.env) {
  return env.ECHO_URL ? { ...BASE_TARGETS, echo: { url: env.ECHO_URL, usd: 0.01, probe: {} } } : BASE_TARGETS;
}

// Build the concrete target URL: substitute {placeholder} path params (each validated against the
// target's pathParams regex, so the host/path stays fixed) and forward the rest as the query string.
// Throws on a missing/invalid path param.
export function buildTargetUrl(t, params) {
  const rest = { ...params };
  let url = t.url;
  for (const [name, re] of Object.entries(t.pathParams || {})) {
    const v = rest[name];
    if (v == null || !re.test(String(v))) throw new Error(`invalid or missing path param '${name}'`);
    url = url.replace(`{${name}}`, encodeURIComponent(String(v)));
    delete rest[name];
  }
  const qs = new URLSearchParams(rest).toString();
  return qs ? `${url}?${qs}` : url;
}
