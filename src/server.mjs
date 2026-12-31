// kaspa-x402 facilitator — corridor #1: pay USDC on Base → consume a Kaspa x402 service (KAS).
// Base side: @x402/express middleware verifies/settles USDC via a hosted x402 facilitator.
// Kaspa side: shells out to kx402 (our KAS payer) to pay the target gateway and returns its result.
import { config } from "dotenv";
import express from "express";
import { mkdirSync, appendFileSync } from "node:fs";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { createFacilitatorConfig } from "@coinbase/x402";
import { SERVICES, DEFAULT_USD, outboundTargets, buildTargetUrl } from "./services.mjs";
import { refreshRate, rateInfo, rateState, costUsd, priceUsd, maxSompi } from "./pricing.mjs";
import { payBaseService } from "./outbound.mjs";
import { createLimiter, limitsFromEnv, ledgerPath, LimitExceeded } from "./limits.mjs";
import { acceptsFromEnv, networkName, payOnText } from "./accepts.mjs";
import { SERVICE_INFO, inputSchemaFor, exampleInputFor, hasExampleInput, missingParams, openapiDocument, llmsTxt, goneAnswer, unpaidBody, listingDescription, ANSWER_SCHEMA_VERSION } from "./catalog.mjs";
import { requestLogger, typicalLatencyFromFile } from "./request-log.mjs";
import { explainRefusedPayments } from "./refused-payment.mjs";
import { CLIENT_GONE, GONE_NOT_CHARGED } from "./delivery.mjs";
import { createKasPayer, refusedByPayerLimits } from "./kas-payer.mjs";
import { OUTPUT_EXAMPLES } from "./output-examples.mjs";
import { createUpstreamCheck, servicesOff, createInputCheck, gatewayRequestUrl, badInputAnswer } from "./upstream.mjs";
import { createTargetHealth, served, FAILED_BASE_CALL } from "./target-health.mjs";
import { outcome } from "./outcomes.mjs";
import { statusBody, cachedStatus } from "./status.mjs";
import { createPaymentRecord, recordSettlements } from "./payment-record.mjs";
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
const PAY_ON = payOnText(ACCEPTS);
const resourceServer = new x402ResourceServer(facilitatorClient);
for (const a of ACCEPTS) resourceServer.register(a.network, new ExactEvmScheme());
// The payments this router has settled or is settling, kept across restarts, so the same payment sent again is told
// what happened to it (payment-record.mjs). Settlements whose outcome is not known (failed, or cut off by a crash)
// stay on the operator's private list.
const paymentRecord = createPaymentRecord({
  file: process.env.PAYMENT_RECORD_FILE || process.env.HOME + "/.k402/router-payment-record.json",
  failedList: process.env.SETTLEMENT_FAILED_LIST || process.env.HOME + "/.k402/router-settlement-failed.jsonl",
});
recordSettlements(resourceServer, paymentRecord);
setInterval(() => paymentRecord.prune(), 3_600_000).unref();

// Payout limits per call and per UTC day, for each corridor (limits.mjs). Bad values stop the start.
const limiter = createLimiter({ file: ledgerPath(), limits: limitsFromEnv() });

// The Base targets on offer, and whether each can be bought right now (target-health.mjs).
const BASE_TARGETS = outboundTargets();
const targetHealth = createTargetHealth({ targets: BASE_TARGETS, network: EVM_NETWORK, everyMs: Number(process.env.TARGET_CHECK_MIN || "10") * 60_000 });

const app = express();
// Behind the Cloudflare tunnel (TLS terminated upstream), so trust X-Forwarded-Proto/Host — otherwise
// the x402 resource URL is built as http:// and the CDP bazaar won't catalog it.
app.set("trust proxy", true);

// One line per request to the paid routes and the discovery files; nothing about the caller is kept.
app.use(requestLogger({ services: SERVICES }));

// --- unpaid routes ---
app.get("/", (_req, res) =>
  res.json({
    service: "kaspa-x402-router",
    corridor: `${PAY_ON} (USDC) → Kaspa (KAS)`,
    pricing: { model: "max(serviceUSD, 0.5 KAS × rate) × (1 + margin)", ...rateInfo() },
    // no prices while the rate is stale or its sources disagree: the router is not quoting then
    prices: rateState().ok ? Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, priceUsd(v.usd)])) : null,
    payoutLimits: limiter.status(),
    // what one call to each Base target costs the router: with payoutLimits.outbound this tells a
    // collecting gateway's backend whether the router would still pay, before any KAS is asked
    outboundTargets: Object.fromEntries(Object.entries(BASE_TARGETS).map(([k, v]) => [k, v.usd])),
    // whether each target can be bought right now; one that is off is refused before any KAS is asked
    outboundTargetStatus: targetHealth.status(),
    // the unpaid input checks asked of the gateways today, and how many were skipped because the budget was spent
    inputChecks: inputRefusal.usage(),
    network: EVM_NETWORK,
    receiver: EVM_ADDRESS,
    accepts: ACCEPTS.map((a) => ({ network: a.network, name: networkName(a.network), asset: "USDC", receiver: a.payTo })),
    services: Object.fromEntries(Object.entries(SERVICE_INFO).filter(([k]) => SERVICES[k]).map(([k, v]) => [k, { url: `${BASE_URL}/call/${k}`, title: v.title, params: Object.keys(v.params) }])),
    usage: `GET /call/<service>?<param>=<value>  (pay USDC on ${PAY_ON}, get the Kaspa service result); see /openapi.json`,
  }),
);
app.get("/health", (_req, res) => res.json({ ok: true }));

const BASE_URL = (process.env.ROUTER_BASE_URL || "https://router.kaspa-402.org").replace(/\/+$/, "");
const currentPrices = () => Object.fromEntries(Object.keys(SERVICE_INFO).filter((k) => SERVICES[k]).map((k) => [k, priceUsd(SERVICES[k].usd)]));
const hasPayment = (req) => !!(req.get("payment-signature") || req.get("x-payment"));

// --- discovery files (free) ---
app.get("/openapi.json", (_req, res) => {
  if (!rateState().ok) return res.status(503).json({ error: "not quoting: the KAS-USD rate is unavailable", ...outcome("rate_unavailable") });
  res.json(openapiDocument({ baseUrl: BASE_URL, prices: currentPrices(), payOn: PAY_ON }));
});
app.get("/llms.txt", (_req, res) => {
  if (!rateState().ok) return res.status(503).type("text/plain").send("not quoting: the KAS-USD rate is unavailable\n");
  res.type("text/plain").send(llmsTxt({ baseUrl: BASE_URL, prices: currentPrices(), payOn: PAY_ON }));
});

// Checks BEFORE the payment gate, for a known service: no quote without a rate (a stale rate, or
// sources that disagree, stop every call), and no call the payout limits would refuse — said before
// the buyer signs anything. Returns true when it has answered.
const OFF = servicesOff();
const selling = createUpstreamCheck({ ttlMs: Number(process.env.UPSTREAM_TTL_S || "60") * 1000 });
// A service is offered only while its Kaspa gateway is itself offering: switched off by hand
// (SERVICES_OFF), or a gateway that answers anything but its 402, means 503 here and no payment asked.
async function unavailable(id) {
  if (OFF.has(id)) return "switched off";
  const up = await selling(SERVICES[id].url);
  return up.ok ? null : up.reason;
}

// An input the Kaspa service refuses (upstream.mjs createInputCheck) is refused here with its reason, as a 400,
// before the buyer is asked to pay; a paid request stops here too, before its payment is settled.
const inputRefusal = createInputCheck({
  ttlMs: Number(process.env.INPUT_CHECK_TTL_S || "300") * 1000,
  perMinute: Number(process.env.INPUT_CHECKS_PER_MIN || "30"),
  perDay: Number(process.env.INPUT_CHECKS_PER_DAY || "2000"),
});
async function refusedInput(id, query, res) {
  const url = gatewayRequestUrl(SERVICES[id].url, SERVICE_INFO[id], query);
  const reason = url ? await inputRefusal(url) : null;
  if (!reason) return false;
  res.status(400).json(badInputAnswer(reason));
  return true;
}

function refusedBeforeGate(svc, res) {
  const rate = rateState();
  if (!rate.ok) {
    res.set("retry-after", "60");
    res.status(503).json({ error: "not quoting: the KAS-USD rate is unavailable", detail: rate.reason, ...outcome("rate_unavailable") });
    return true;
  }
  const over = limiter.check("inbound", costUsd(svc.usd));
  if (over) {
    if (over.kind === "day") res.set("retry-after", "3600");
    res.status(503).json({ error: `not available: the router's payout limit (per ${over.kind}) is reached`, ...outcome(over.kind === "day" ? "payout_limit_day" : "payout_limit_call") });
    return true;
  }
  return false;
}

// One resource per service: /call/<service>. An unknown service is a 404. Parameters are NOT
// checked here: an unpaid probe must reach the gate and get its 402 (catalog crawlers probe without
// input). A paid call with a parameter missing is refused in the handler, before any KAS is paid,
// and a >=400 answer cancels the USDC settlement.
app.get("/call/:service", async (req, res, next) => {
  const svc = SERVICES[req.params.service];
  if (!svc || !SERVICE_INFO[req.params.service]) {
    return res.status(404).json({ error: `unknown service '${req.params.service}'; choose one of: ${Object.keys(SERVICE_INFO).join(", ")}`, ...outcome("unknown_service") });
  }
  if (refusedBeforeGate(svc, res)) return;
  const why = await unavailable(req.params.service);
  if (why) {
    res.set("retry-after", "300");
    return res.status(503).json({ error: `service '${req.params.service}' is not available right now — no payment is asked`, detail: why, ...outcome("service_not_ready") });
  }
  if (await refusedInput(req.params.service, req.query, res)) return;
  next();
});

// The older form, /call?service=<id>, still works. The buyer's payment rides in a header, so a
// discovery probe (no header) can be told from a paid call, and one we can't fulfil is never settled:
//   • present-but-unknown service (a typo) → clean 400 (and, if paid, before the gate settles)
//   • service entirely absent             → 410 Gone, paid or not, with each service's own address
app.get("/call", async (req, res, next) => {
  const svc = req.query.service;
  if (!rateState().ok) return void refusedBeforeGate({ usd: DEFAULT_USD }, res);
  if (Object.hasOwn(SERVICES, svc)) {
    if (refusedBeforeGate(SERVICES[svc], res)) return;
    const why = await unavailable(svc);
    if (why) {
      res.set("retry-after", "300");
      return res.status(503).json({ error: `service '${svc}' is not available right now — no payment is asked`, detail: why, ...outcome("service_not_ready") });
    }
    if (SERVICE_INFO[svc] && await refusedInput(svc, req.query, res)) return;
  } else {
    const choices = Object.keys(SERVICES).join(", ");
    if (svc !== undefined) return res.status(400).json({ error: `unknown service '${svc}'; choose one of: ${choices}`, ...outcome("unknown_service") });
    // Bare /call is gone: it was one catalog entry for every service, with one price and an old
    // description. Each service has its own resource; a catalog that asks here is told so.
    return res.status(410).json(goneAnswer(BASE_URL));
  }
  next();
});

// --- paid routes (USDC gates them) ---
// The same USD price on every network the router accepts; the buyer picks one.
const acceptsAt = (price) => ACCEPTS.map((a) => ({ scheme: "exact", price, network: a.network, payTo: a.payTo }));
const routes = {
  // Older form: one resource for every service, priced by the `service` parameter. Kept for existing
  // callers; it declares no discovery extension, so catalogs index the per-service resources below.
  "GET /call": {
    // (Unknown services are rejected by the pre-check above, before this runs — so svc is valid here.)
    accepts: acceptsAt((context) => priceUsd(SERVICES[context.adapter.getQueryParam?.("service")]?.usd ?? DEFAULT_USD)),
    resource: RESOURCE_URL,
    serviceName: "Kaspa x402 Router",
    tags: ["kaspa", "cross-chain", "usdc", "router"],
    description: `Any of the router's Kaspa services, chosen with ?service=<id>. Pay USDC on ${PAY_ON}; the router pays the Kaspa service in KAS and returns its result with a receipt. Prefer the per-service resources at /call/<service>.`,
    mimeType: "application/json",
  },
};
// Typical latency per service, from the operator's own paid calls in the request log; read at start and hourly.
let latency = typicalLatencyFromFile();
setInterval(() => { latency = typicalLatencyFromFile(); }, 3_600_000).unref();

// GET /status (status.mjs): built from what the router already knows, cached for STATUS_CACHE_S. A visitor never
// causes a gateway request. So that a quiet service still shows a recent answer, the router itself asks the gateways
// whose last answer is older than STATUS_REFRESH_MIN minutes, on a timer: a service buyers are calling costs nothing
// extra, a quiet one at most one question per interval.
const SOLD = Object.keys(SERVICE_INFO).filter((k) => SERVICES[k]);
const status = cachedStatus(() => statusBody({
  ids: SOLD, off: OFF, urlOf: (id) => SERVICES[id].url, peek: selling.peek, quoting: rateState().ok,
  dayLimitReached: (id) => limiter.check("inbound", costUsd(SERVICES[id].usd))?.kind === "day", latency, now: Date.now(),
}), { ttlMs: Number(process.env.STATUS_CACHE_S || "30") * 1000 });
const STATUS_REFRESH_MS = Number(process.env.STATUS_REFRESH_MIN || "10") * 60_000;
const refreshQuiet = () => selling.refreshOlderThan(SOLD.filter((id) => !OFF.has(id)).map((id) => SERVICES[id].url), STATUS_REFRESH_MS).catch(() => {});
refreshQuiet();
setInterval(refreshQuiet, STATUS_REFRESH_MS).unref();
app.get("/status", (_req, res) => {
  res.set("cache-control", `public, max-age=${Number(process.env.STATUS_CACHE_S || "30")}`);
  res.json(status());
});
for (const [id, info] of Object.entries(SERVICE_INFO)) {
  if (!SERVICES[id]) continue;
  routes[`GET /call/${id}`] = {
    // The unpaid 402's body: what the call returns, how to call it, an example, and that a failed call is not
    // charged (catalog.mjs unpaidBody). The offer in the PAYMENT-REQUIRED header is not touched by this.
    unpaidResponseBody: () => ({ contentType: "application/json",
      body: unpaidBody(id, info, { baseUrl: BASE_URL, exampleOutput: OUTPUT_EXAMPLES[id], typicalLatencyMs: latency[id] }) }),
    // FX pricing: the Kaspa service's cost in USDC at the live rate, plus the margin.
    accepts: acceptsAt(() => priceUsd(SERVICES[id].usd)),
    // A fixed, query-less resource URL: every payment for this service echoes the same resource, so a
    // catalog holds one entry per service. Metadata only — not part of the signed authorization.
    resource: `${BASE_URL}/call/${id}`,
    serviceName: info.title,
    tags: info.tags,
    description: listingDescription(info, PAY_ON),
    mimeType: "application/json",
    // Bazaar discovery: how to call it and what comes back, so facilitators and agents can catalog it.
    // A service without an example input is not declared: the catalogs reject such a declaration.
    extensions: hasExampleInput(info) ? {
      ...declareDiscoveryExtension({
        method: "GET",
        input: exampleInputFor(info),
        inputSchema: inputSchemaFor(info),
        // only a real, captured answer is declared as the example (output-examples.mjs)
        ...(OUTPUT_EXAMPLES[id] ? { output: { example: OUTPUT_EXAMPLES[id] } } : {}),
      }),
    } : {},
  };
}
// a refused payment is answered with its reason in the body, and logged; a payment an earlier request holds or used is
// answered with what happened to that request (refused-payment.mjs)
app.use(explainRefusedPayments({ record: paymentRecord }));
app.use(paymentMiddleware(routes, resourceServer));

async function handleCall(service, params, res) {
  const svc = SERVICES[service];
  if (!svc) {
    return res.status(400).json({ error: `unknown service '${service}'; choose one of: ${Object.keys(SERVICES).join(", ")}`, ...outcome("unknown_service") });
  }
  // A call that cannot be served as asked is refused before any KAS is paid; the buyer is not charged.
  const missing = SERVICE_INFO[service] ? missingParams(SERVICE_INFO[service], params) : [];
  if (missing.length) {
    return res.status(400).json({ ok: false, error: `missing parameter: ${missing.join(", ")} — you were not charged`, ...outcome("missing_parameter") });
  }
  const qs = new URLSearchParams(params).toString();
  const targetUrl = qs ? `${svc.url}?${qs}` : svc.url;
  try {
    // Checked again here, inside the queue's order: the pre-check ran before this buyer's turn. The
    // payout is recorded before it is made, and kx402 is told the most KAS it may pay for it.
    const cost = costUsd(svc.usd);
    const cap = maxSompi(svc.usd);
    const { result, settlement } = await payKaspaSerial(targetUrl, cap, () => {
      if (res.locals.clientGone?.()) throw new ClientGone(); // gone while waiting for its turn: nothing is paid on either side
      limiter.reserve("inbound", cost, { service, maxSompi: String(cap) });
    });
    // The payment is settled when this handler has answered. A buyer whose connection has closed by now would be
    // charged for an answer nobody receives, so the answer is an error status instead: that cancels the settlement.
    if (res.locals.clientGone?.()) return goneNotCharged(res, service, true);
    res.locals.answered = true; // from here an error comes from the settlement (refused-payment.mjs)
    res.json({ schemaVersion: ANSWER_SCHEMA_VERSION, ok: true, via: "kaspa-x402-router", service, kaspaSettlement: settlement, result });
  } catch (e) {
    if (e instanceof ClientGone) return goneNotCharged(res, service, false);
    if (e instanceof LimitExceeded || e.name === "RateUnavailable") {
      // Nothing was paid. A >=400 answer cancels the USDC settlement, so the buyer is not charged.
      console.error("call refused before the KAS leg:", e.message);
      return res.status(503).json({ ok: false, error: "not available right now — you were not charged", detail: e.name === "LimitExceeded" ? `payout limit (per ${e.kind})` : "KAS-USD rate unavailable",
        ...outcome(e.name === "LimitExceeded" ? (e.kind === "day" ? "payout_limit_day" : "payout_limit_call") : "rate_unavailable") });
    }
    if (refusedByPayerLimits(e)) {
      // kx402 refused before signing, for the operator's spending limits: no KAS was paid, and the >=400 answer
      // cancels the USDC settlement. 503 like the router's own payout limits: the service is there, but not now.
      console.error("call refused by the payer's spending limits:", String(e.message ?? e).slice(0, 300));
      return res.status(503).json({ ok: false, error: "not available right now — you were not charged", detail: "payer spending limit", ...outcome("payer_limit") });
    }
    // The x402 middleware settles the USDC AFTER the handler and CANCELS on a >=400 response (see
    // @x402/express: `if (res.statusCode >= 400) cancellationDispatcher.cancel()`), so an error status
    // here means the buyer's USDC is never collected — no refund is owed (verified on mainnet: a failed
    // KAS leg left the buyer's balance unchanged). We log the failure for observability/alerting, not refunds.
    logFailedSettlement({ service, target: svc.url, error: String(e).slice(0, 300) });
    console.error("kaspa leg failed — USDC settlement auto-cancelled (buyer not charged):", String(e).slice(0, 300));
    // 500, not 502: the proxy in front of the router replaces an origin's 502 with its own HTML error
    // page, and the buyer then never reads that they were not charged (seen on mainnet, 2026-12-25).
    res.status(500).json({ ok: false, error: "the Kaspa service did not return a result — you were not charged", ...outcome("kaspa_leg_failed") });
  }
}

// The buyer's connection closed before the answer was ready (delivery.mjs). Nobody reads this answer; its status
// is what matters: >=400, so the payment is not settled. `kasPaid`: the router had already paid the Kaspa service.
class ClientGone extends Error {}
function goneNotCharged(res, service, kasPaid) {
  res.locals.undelivered = GONE_NOT_CHARGED;
  console.error(`${service}: ${GONE_NOT_CHARGED}${kasPaid ? " (the Kaspa service had been paid)" : ""}`);
  return res.status(CLIENT_GONE).json({ ok: false, error: "the connection closed before the answer was ready — you were not charged", ...outcome("client_gone") });
}

app.get("/call/:service", (req, res) => handleCall(req.params.service, req.query, res));
app.get("/call", (req, res) => { const { service, ...rest } = req.query; return handleCall(service, rest, res); });

// Corridor #2 collect-side backend: a Kaspa x402 gateway collects the KAS, then calls this
// (secret-gated) to have the router pay the target Base x402 service and return its result.
app.get("/outbound", async (req, res) => {
  if (!ROUTER_SECRET || req.get("x-gateway-secret") !== ROUTER_SECRET) {
    return res.status(403).json({ error: "forbidden", ...outcome("forbidden") });
  }
  const { target, body: bodyParam, tierMax: tierMaxRaw, ...rest } = req.query;
  const t = BASE_TARGETS[target];
  if (!t) {
    return res.status(400).json({ error: `unknown base target '${target}'; choose: ${Object.keys(BASE_TARGETS).join(", ")}`, ...outcome("outbound_bad_request") });
  }
  // Tier ceiling: how much USD this request's KAS actually covers. provider2 sets it authoritatively
  // per collecting gateway (the caller can't) and defaults conservatively. A target priced above the
  // ceiling means the caller paid a cheap-tier gateway for a pricey service → refuse before paying.
  const tierMax = Number(tierMaxRaw ?? 0.02);
  if (t.usd > tierMax + 1e-9) {
    return res.status(400).json({ error: `target '${target}' ($${t.usd}) exceeds this gateway's tier ceiling ($${tierMax}) — use the higher-tier outbound gateway`, ...outcome("outbound_bad_request") });
  }
  const method = t.method || "GET";
  let url, body;
  try {
    url = buildTargetUrl(t, rest); // substitute validated path params (e.g. {contract}); rest → query
    // POST targets take their input as a JSON body, passed by the caller as ?body=<json>.
    if (method === "POST") body = bodyParam ? JSON.parse(bodyParam) : {};
  } catch (e) {
    return res.status(400).json({ error: method === "POST" && bodyParam ? "invalid 'body' param (must be JSON)" : String(e.message), ...outcome("outbound_bad_request") });
  }
  // KAS was already collected upstream from here on: every refusal and failure below is written to
  // the failed-outbound log and answered with an error status, so the collecting gateway records the
  // payment as taken and not served. It must never read as a success.
  const fail = (status, error, extra = {}) => {
    logFailedOutbound({ target, status, error, ...(extra.base ? { baseStatus: extra.base.status } : {}) });
    console.error("outbound failed (KAS already collected):", target, error);
    return res.status(status).json({ ok: false, error, ...extra, ...outcome("outbound_not_served") });
  };
  const health = targetHealth.status()[target];
  if (!health.ok) return fail(503, "base target unavailable — base service not paid", { detail: health.reason });
  try {
    // The router's own limits on what it pays out on Base, per call and per day. Recorded before paying.
    limiter.reserve("outbound", t.usd, { target });
  } catch (e) {
    if (!(e instanceof LimitExceeded)) throw e;
    return fail(503, `router payout limit (per ${e.kind}) reached — base service not paid`);
  }
  let base;
  try {
    // Cap the spend at the target's whitelisted price so a service can't overcharge the outbound payer.
    base = await payBaseService(url, { method, body, maxUsd: t.usd });
  } catch (e) {
    targetHealth.paid(target, false);
    return fail(FAILED_BASE_CALL, "base payment failed", { detail: String(e).slice(0, 300) });
  }
  // The Base service answered, but not with a result (a 403 or a 500 after the payment was offered).
  if (!served(base)) {
    targetHealth.paid(target, false);
    return fail(FAILED_BASE_CALL, `base service answered ${base.status} — no result`, { base });
  }
  targetHealth.paid(target, true);
  res.json({ ok: true, via: "kaspa-x402-router (outbound)", target: url, base });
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

// The same for the outbound corridor: Base calls that were refused or failed AFTER the collecting
// gateway took the customer's KAS. The gateway's own failure list is the refund ledger; this file
// lets the delivery watch check that list against what the router saw.
const FAILED_OUTBOUND_LOG = process.env.HOME + "/.k402/router-failed-outbound.jsonl";
function logFailedOutbound(rec) {
  try {
    mkdirSync(FAILED_OUTBOUND_LOG.replace(/\/[^/]+$/, ""), { recursive: true });
    appendFileSync(FAILED_OUTBOUND_LOG, JSON.stringify({ ts: Math.floor(Date.now() / 1000), ...rec }) + "\n");
  } catch { /* best-effort */ }
}

// Pay the Kaspa gateway with kx402: one kx402 kept open for all payments (kas-payer.mjs). → { result, settlement },
// where settlement is a verifiable receipt of the KAS leg (txid + amount + finality). kx402 refuses an offer above
// `maxSompi` before it builds a transaction, and holds the payer wallet's lock while it spends (payer-lock.mjs).
const kasPayer = createKasPayer({ kx402: KX402, configFile: KX402_CONFIG });
const payKaspa = (url, maxSompi) => kasPayer.pay(url, maxSompi);

await refreshRate();
setInterval(refreshRate, 60_000).unref();
// the free check of every Base target: at the start, then whichever is due (target-health.mjs)
targetHealth.probeDue();
setInterval(() => targetHealth.probeDue(), 30_000).unref();
if (!rateState().ok) console.error("starting without a usable KAS-USD rate — not quoting until one is available:", rateState().reason);

app.listen(Number(PORT || 4402), () =>
  console.log(`kaspa-x402-router on :${PORT || 4402}  (receiving ${ACCEPTS.map((a) => `${a.payTo} on ${a.network}`).join(", ")}; facilitator ${useCdp ? "CDP/mainnet" : "x402.org/testnet"}; KAS-USD ${rateInfo().kasUsd}, margin ${rateInfo().margin}; payout limits ${JSON.stringify(limitsFromEnv())})`),
);
