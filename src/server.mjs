// kaspa-x402 facilitator — corridor #1: pay USDC on Base → consume a Kaspa x402 service (KAS).
// Base side: @x402/express middleware verifies/settles USDC via a hosted x402 facilitator.
// Kaspa side: shells out to kx402 (our KAS payer) to pay the target gateway and returns its result.
import { config } from "dotenv";
import express from "express";
import { spawn } from "node:child_process";
import { mkdirSync, appendFileSync } from "node:fs";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { createFacilitatorConfig } from "@coinbase/x402";
import { SERVICES, DEFAULT_USD, BASE_TARGETS, buildTargetUrl } from "./services.mjs";
import { refreshRate, rateInfo, rateState, costUsd, priceUsd, maxSompi } from "./pricing.mjs";
import { payBaseService } from "./outbound.mjs";
import { createLimiter, limitsFromEnv, ledgerPath, LimitExceeded } from "./limits.mjs";
import { acceptsFromEnv, networkName } from "./accepts.mjs";
config({ path: process.env.ENV_FILE || ".env" });

const { EVM_ADDRESS, EVM_NETWORK, FACILITATOR_URL, PORT, KX402, KX402_CONFIG, ROUTER_SECRET } = process.env;
for (const [k, v] of Object.entries({ EVM_ADDRESS, EVM_NETWORK, FACILITATOR_URL, KX402, KX402_CONFIG })) {
  if (!v) { console.error(`missing env ${k}`); process.exit(1); }
}

// Canonical resource URL for discovery. Without this, the x402 middleware derives the resource from
// the LIVE request URL (protocol+host+originalUrl) — so /call?service=ask&q=hi and /call?service=…&address=…
// each become a DIFFERENT resource that CDP sees exactly once. Pinning one stable, query-less URL means
// every payment echoes the same resource, so CDP's indexer catalogs a single, canonical entry.
const RESOURCE_URL = process.env.ROUTER_RESOURCE_URL || "https://router.kaspa-402.org/call";

// Mainnet: Coinbase CDP facilitator (signed JWT auth from CDP_API_KEY_ID/SECRET). Testnet: x402.org.
const useCdp = !!(process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET);
const facilitatorClient = new HTTPFacilitatorClient(useCdp ? createFacilitatorConfig() : { url: FACILITATOR_URL });
// Networks the router takes payment on: EVM_NETWORK, plus any in EXTRA_ACCEPTS (accepts.mjs).
const ACCEPTS = acceptsFromEnv();
const PAY_ON = ACCEPTS.map((a) => networkName(a.network)).join(", ").replace(/, ([^,]*)$/, " or $1");
const resourceServer = new x402ResourceServer(facilitatorClient);
for (const a of ACCEPTS) resourceServer.register(a.network, new ExactEvmScheme());

// Payout limits per call and per UTC day, for each corridor (limits.mjs). Bad values stop the start.
const limiter = createLimiter({ file: ledgerPath(), limits: limitsFromEnv() });

const app = express();
// Behind the Cloudflare tunnel (TLS terminated upstream), so trust X-Forwarded-Proto/Host — otherwise
// the x402 resource URL is built as http:// and the CDP bazaar won't catalog it.
app.set("trust proxy", true);

// --- unpaid routes ---
app.get("/", (_req, res) =>
  res.json({
    service: "kaspa-x402-router",
    corridor: "Base (USDC) → Kaspa (KAS)",
    pricing: { model: "max(serviceUSD, 0.5 KAS × rate) × (1 + margin)", ...rateInfo() },
    // no prices while the rate is stale or its sources disagree: the router is not quoting then
    prices: rateState().ok ? Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, priceUsd(v.usd)])) : null,
    payoutLimits: limiter.status(),
    network: EVM_NETWORK,
    receiver: EVM_ADDRESS,
    accepts: ACCEPTS.map((a) => ({ network: a.network, name: networkName(a.network), asset: "USDC", receiver: a.payTo })),
    usage: `GET /call?service=<id>&<params>  (pay USDC on ${PAY_ON}, get the Kaspa service result)`,
  }),
);
app.get("/health", (_req, res) => res.json({ ok: true }));

// Pre-check /call BEFORE the payment gate. The buyer's payment rides in the X-PAYMENT header, so we
// can tell a discovery probe (no header) from a real paid call and never settle one we can't fulfill:
//   • present-but-unknown service (a typo) → clean 400 (and, if paid, before the gate settles)
//   • service entirely absent + PAID       → 400 before the gate settles (never charge for nothing)
//   • service entirely absent + UNPAID     → fall through so the 402 gate answers — this makes the
//     canonical query-less /call a valid, crawlable x402 resource for discovery.
app.get("/call", (req, res, next) => {
  const svc = req.query.service;
  // No quote without a rate: a stale rate, or sources that disagree, stop every call before the gate.
  const rate = rateState();
  if (!rate.ok) {
    res.set("retry-after", "60");
    return res.status(503).json({ error: "not quoting: the KAS-USD rate is unavailable", detail: rate.reason });
  }
  // Nor a call the payout limits would refuse: say so before the buyer signs anything.
  if (SERVICES[svc]) {
    const over = limiter.check("inbound", costUsd(SERVICES[svc].usd));
    if (over) {
      if (over.kind === "day") res.set("retry-after", "3600");
      return res.status(503).json({ error: `not available: the router's payout limit (per ${over.kind}) is reached` });
    }
  }
  if (!SERVICES[svc]) {
    const choices = Object.keys(SERVICES).join(", ");
    if (svc !== undefined) {
      return res.status(400).json({ error: `unknown service '${svc}'; choose one of: ${choices}` });
    }
    if (req.get("x-payment")) {
      return res.status(400).json({ error: `no service specified; choose one of: ${choices}` });
    }
    // unpaid + no service → discovery probe: let the payment gate respond with a 402.
  }
  next();
});

// --- paid proxy route (USDC on Base gates it) ---
app.use(
  paymentMiddleware(
    {
      "GET /call": {
        // The same USD price on every network the router accepts; the buyer picks one.
        accepts: ACCEPTS.map((a) => ({
          scheme: "exact",
          // FX pricing: charge the Kaspa service's cost (in USDC at the live rate) + margin, per service.
          // (Unknown services are rejected by the pre-check below, before this runs — so svc is valid here.)
          price: (context) => priceUsd(SERVICES[context.adapter.getQueryParam?.("service")]?.usd ?? DEFAULT_USD),
          network: a.network,
          payTo: a.payTo,
        })),
        // Canonical, query-less resource URL + a searchable name/tags so CDP catalogs ONE stable entry
        // (not a distinct resource per query string). These are metadata only — not part of the signed
        // EIP-3009 authorization — so settlement is unaffected.
        resource: RESOURCE_URL,
        serviceName: "Kaspa x402 Router",
        tags: ["kaspa", "cross-chain", "usdc", "base", "router"],
        description: `Pay USDC on ${PAY_ON}; the router pays the target Kaspa x402 service in KAS and returns its result + a settlement receipt. Price = Kaspa cost × live FX + margin.`,
        mimeType: "application/json",
        // Bazaar discovery: describe how to call /call so facilitators/agents can catalog + invoke it.
        extensions: {
          ...declareDiscoveryExtension({
            method: "GET",
            input: { service: "exposure", address: "kaspa:qpz2vgvlxhmyhmt22h538pjzmvvd52nuut80y5zulgpvyerlskvvwm7n4uk5a" },
            inputSchema: {
              type: "object",
              properties: {
                service: { type: "string", enum: Object.keys(SERVICES), description: "Kaspa service to invoke" },
                address: { type: "string", description: "kaspa: address — exposure, cluster, reserve (covenantAddress), or ghost target" },
                q: { type: "string", description: "question — ask (Kaspa-expert RAG)" },
                asset: { type: "string", description: "krc20:TICKER or krc721:NAME — research" },
                scriptHex: { type: "string", description: "covenant script hex — redteam" },
                covenantAddress: { type: "string", description: "covenant address — reserve" },
                target: { type: "string", description: "kaspa: address or txid — ghost (fund trace)" },
              },
              required: ["service"],
            },
            output: {
              example: {
                ok: true, via: "kaspa-x402-router",
                kaspaSettlement: { network: "kaspa:mainnet", txid: "25f02ff4…", amountKas: 1.06, finality: "accepted", explorer: "https://explorer.kaspa.org/txs/…" },
                result: { "…": "service-specific payload (e.g. exposure score, entity cluster, covenant findings)" },
              },
            },
          }),
        },
      },
    },
    resourceServer,
  ),
);

app.get("/call", async (req, res) => {
  const { service, ...rest } = req.query;
  const svc = SERVICES[service];
  if (!svc) {
    return res.status(400).json({ error: `unknown service '${service}'; choose one of: ${Object.keys(SERVICES).join(", ")}` });
  }
  const qs = new URLSearchParams(rest).toString();
  const targetUrl = qs ? `${svc.url}?${qs}` : svc.url;
  try {
    // Checked again here, inside the queue's order: the pre-check ran before this buyer's turn. The
    // payout is recorded before it is made, and kx402 is told the most KAS it may pay for it.
    const cost = costUsd(svc.usd);
    const cap = maxSompi(svc.usd);
    const { result, settlement } = await payKaspaSerial(targetUrl, cap, () => limiter.reserve("inbound", cost, { service, maxSompi: String(cap) }));
    res.json({ ok: true, via: "kaspa-x402-router", target: targetUrl, kaspaSettlement: settlement, result });
  } catch (e) {
    if (e instanceof LimitExceeded || e.name === "RateUnavailable") {
      // Nothing was paid. A >=400 answer cancels the USDC settlement, so the buyer is not charged.
      console.error("call refused before the KAS leg:", e.message);
      return res.status(503).json({ ok: false, error: "not available right now — you were not charged", detail: e.name === "LimitExceeded" ? `payout limit (per ${e.kind})` : "KAS-USD rate unavailable" });
    }
    // The x402 middleware settles the USDC AFTER the handler and CANCELS on a >=400 response (see
    // @x402/express: `if (res.statusCode >= 400) cancellationDispatcher.cancel()`), so returning 502
    // here means the buyer's USDC is never collected — no refund is owed (verified on mainnet: a failed
    // KAS leg left the buyer's balance unchanged). We log the failure for observability/alerting, not refunds.
    logFailedSettlement({ service, target: targetUrl, error: String(e).slice(0, 300) });
    console.error("kaspa leg failed — USDC settlement auto-cancelled (buyer not charged):", String(e).slice(0, 300));
    res.status(502).json({ ok: false, error: "kaspa settlement failed — you were not charged" });
  }
});

// Corridor #2 collect-side backend: a Kaspa x402 gateway collects the KAS, then calls this
// (secret-gated) to have the router pay the target Base x402 service and return its result.
app.get("/outbound", async (req, res) => {
  if (!ROUTER_SECRET || req.get("x-gateway-secret") !== ROUTER_SECRET) {
    return res.status(403).json({ error: "forbidden" });
  }
  const { target, body: bodyParam, tierMax: tierMaxRaw, ...rest } = req.query;
  const t = BASE_TARGETS[target];
  if (!t) {
    return res.status(400).json({ error: `unknown base target '${target}'; choose: ${Object.keys(BASE_TARGETS).join(", ")}` });
  }
  // Tier ceiling: how much USD this request's KAS actually covers. provider2 sets it authoritatively
  // per collecting gateway (the caller can't) and defaults conservatively. A target priced above the
  // ceiling means the caller paid a cheap-tier gateway for a pricey service → refuse before paying.
  const tierMax = Number(tierMaxRaw ?? 0.02);
  if (t.usd > tierMax + 1e-9) {
    return res.status(400).json({ error: `target '${target}' ($${t.usd}) exceeds this gateway's tier ceiling ($${tierMax}) — use the higher-tier outbound gateway` });
  }
  const method = t.method || "GET";
  let url, body;
  try {
    url = buildTargetUrl(t, rest); // substitute validated path params (e.g. {contract}); rest → query
    // POST targets take their input as a JSON body, passed by the caller as ?body=<json>.
    if (method === "POST") body = bodyParam ? JSON.parse(bodyParam) : {};
  } catch (e) {
    return res.status(400).json({ error: method === "POST" && bodyParam ? "invalid 'body' param (must be JSON)" : String(e.message) });
  }
  try {
    // The router's own limits on what it pays out on Base, per call and per day. Recorded before paying.
    limiter.reserve("outbound", t.usd, { target });
  } catch (e) {
    if (!(e instanceof LimitExceeded)) throw e;
    // KAS was already collected upstream; nothing was paid on Base.
    console.error("outbound refused (KAS already collected):", e.message);
    return res.status(503).json({ ok: false, error: `router payout limit (per ${e.kind}) reached — base service not paid` });
  }
  try {
    // Cap the spend at the target's whitelisted price so a service can't overcharge the outbound payer.
    const base = await payBaseService(url, { method, body, maxUsd: t.usd });
    res.json({ ok: true, via: "kaspa-x402-router (outbound)", target: url, base });
  } catch (e) {
    // KAS was already collected upstream here. MVP surfaces the failure; refund is a TODO.
    console.error("base payment failed (KAS already collected):", String(e).slice(0, 300));
    res.status(502).json({ ok: false, error: "base payment failed", detail: String(e).slice(0, 300) });
  }
});

// Serialize KAS settlements: the payer spends a SINGLE UTXO, so concurrent calls would race to
// double-spend it and all but one would fail. Requests queue and settle one at a time.
let _kasQueue = Promise.resolve();
// `before` runs at the call's turn, just before its payment (it records the payout, or throws).
function payKaspaSerial(url, maxSompi, before) {
  const run = _kasQueue.then(() => { before?.(); return payKaspa(url, maxSompi); });
  _kasQueue = run.then(() => {}, () => {}); // keep the chain alive regardless of outcome
  return run;
}

// Durable record of KAS-leg failures for observability/alerting. The buyer is NOT charged on these
// (the x402 middleware cancels the USDC settlement when the handler returns >=400), so this is a
// "which gateway is failing" signal, not a refund ledger.
const FAILED_LOG = process.env.HOME + "/.k402/router-failed-settlements.jsonl";
function logFailedSettlement(rec) {
  try {
    mkdirSync(FAILED_LOG.replace(/\/[^/]+$/, ""), { recursive: true });
    appendFileSync(FAILED_LOG, JSON.stringify({ ts: Math.floor(Date.now() / 1000), ...rec }) + "\n");
  } catch { /* best-effort */ }
}

// Shell out to kx402 (structured --json) to pay the Kaspa gateway; return { result, settlement }
// where settlement is a verifiable receipt of the KAS leg (txid + amount + finality).
// kx402 refuses an offer above `maxSompi` before it builds a transaction.
function payKaspa(url, maxSompi) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [KX402, "pay", url, "--json", "--config-file", KX402_CONFIG, "--max", String(maxSompi)], { timeout: 180000 });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      let r;
      try { r = JSON.parse(out); } catch {
        return reject(new Error((err || out).slice(-300) || `kx402 exited ${code}: no JSON`));
      }
      if (!(r.status >= 200 && r.status < 300)) {
        return reject(new Error(`kaspa gateway ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`));
      }
      // settlement txid from the gateway's PAYMENT-RESPONSE header if present, else the payer's broadcast txid
      const txid = r.settlement?.transaction || r.txid || null;
      const settlement = txid
        ? {
            network: "kaspa:mainnet",
            txid,
            amountKas: r.offer?.amount ? Number(r.offer.amount) / 1e8 : null,
            finality: r.settlement?.finality || "accepted",
            explorer: `https://explorer.kaspa.org/txs/${txid}`,
          }
        : null;
      resolve({ result: r.body?.result ?? r.body, settlement });
    });
    p.on("error", reject);
  });
}

await refreshRate();
setInterval(refreshRate, 60_000).unref();
if (!rateState().ok) console.error("starting without a usable KAS-USD rate — not quoting until one is available:", rateState().reason);

app.listen(Number(PORT || 4402), () =>
  console.log(`kaspa-x402-router on :${PORT || 4402}  (receiving ${ACCEPTS.map((a) => `${a.payTo} on ${a.network}`).join(", ")}; facilitator ${useCdp ? "CDP/mainnet" : "x402.org/testnet"}; KAS-USD ${rateInfo().kasUsd}, margin ${rateInfo().margin}; payout limits ${JSON.stringify(limitsFromEnv())})`),
);
