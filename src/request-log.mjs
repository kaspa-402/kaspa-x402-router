// A record of the requests the router answers, so "did anyone come, and what happened" has an
// answer. One JSON line per request to the paid routes and the discovery files:
//   { ts, route, status, paid, network, own, ms, refused, undelivered }
// `own` is on a paid request when the operator's own paying addresses are configured (OWN_PAYERS): true when the
// payer is one of them, false when it is not. It is the only thing derived from the payer, so that the operator's
// test and listing payments can be told from a buyer's; the payer's address itself is never written.
// `ms` is how long the router took to answer.
// `refused` is there only when a payment was refused: at which stage and why (refused-payment.mjs).
// `undelivered` is there only when the answer was not sent, and says why (delivery.mjs): the buyer had gone before a
// paid call was settled (not charged), the answer failed to go out after settlement, or an unpaid caller hung up.
// `route` is the service, never the query: no question, address or other input is kept. Nothing
// about the caller is kept either: no IP address, no wallet address, no user agent.
import { mkdirSync, appendFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { watchDelivery, unsentOutcome, logUndelivered } from "./delivery.mjs";

export const requestLogPath = (env = process.env) => env.REQUEST_LOG || `${env.HOME}/.k402/router-requests.jsonl`;

// What is logged under which name; null for paths that are not logged.
export function routeOf(path, query = {}, services = {}) {
  if (path === "/openapi.json" || path === "/llms.txt" || path === "/" || path === "/status") return path;
  if (path === "/outbound") return "outbound";
  const m = /^\/call(?:\/([^/]+))?\/?$/.exec(path);
  if (!m) return null;
  const id = m[1] ?? query.service;
  if (id === undefined) return "call:(none)";
  return Object.hasOwn(services, id) ? `call:${id}` : "call:(unknown)";
}

// The operator's own paying addresses, from OWN_PAYERS (comma-separated). Empty: `own` is not recorded.
export const ownPayers = (env = process.env) =>
  new Set(String(env.OWN_PAYERS || "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean));

// The payment header of x402 v2, or v1's: its presence, for v2 the network the buyer chose, and (when `own` holds
// addresses) whether the payer is one of them. The payer is compared and dropped; it is not returned.
export function paymentOf(headers = {}, own = new Set()) {
  const raw = headers["payment-signature"] ?? headers["x-payment"];
  if (!raw) return { paid: false };
  let network, payer;
  try {
    const p = JSON.parse(Buffer.from(String(raw), "base64").toString("utf8"));
    network = p?.accepted?.network;
    payer = p?.payload?.authorization?.from ?? p?.payload?.permit2Authorization?.from;
  } catch { /* not decodable: still a payment attempt */ }
  const out = { paid: true };
  if (typeof network === "string" && /^[a-z0-9]+:[A-Za-z0-9]{1,40}$/.test(network)) out.network = network;
  if (own.size && typeof payer === "string") out.own = own.has(payer.toLowerCase());
  return out;
}

export function requestRecord({ path, query, headers, status, now = Date.now(), services, refused, own, ms, undelivered }) {
  const route = routeOf(path, query, services);
  if (!route) return null;
  return { ts: Math.floor(now / 1000), route, status, ...paymentOf(headers, own),
    ...(Number.isFinite(ms) ? { ms: Math.round(ms) } : {}), ...(refused ? { refused } : {}),
    ...(undelivered ? { undelivered } : {}) };
}

// Express middleware. A log that cannot be written never fails a request. The line is written when the answer has
// been sent, or when it was ready and the caller had gone. `res.locals.clientGone()` tells a handler whether the
// caller's connection has closed; `onUnsentSettled` is told of an answer not sent after its payment settled.
export function requestLogger({ file = requestLogPath(), services, own = ownPayers(), onUnsentSettled = logUndelivered }) {
  let dirMade = false;
  return (req, res, next) => {
    const path = req.path, query = req.query; // as they are now: routers may rewrite them later
    const started = performance.now();
    const delivery = watchDelivery(res, ({ sent }) => {
      const unsent = sent ? {} : unsentOutcome({ paid: paymentOf(req.headers).paid, status: res.statusCode, noted: res.locals?.undelivered,
        getHeader: (name) => res.getHeader(name) });
      const rec = requestRecord({ path, query, headers: req.headers, status: res.statusCode, services, refused: res.locals?.refused,
        own, ms: performance.now() - started, undelivered: unsent.undelivered });
      if (!rec) return;
      if (unsent.settlement) { try { onUnsentSettled({ route: rec.route, settlement: unsent.settlement }); } catch { /* best-effort */ } }
      try {
        if (!dirMade) { mkdirSync(dirname(file), { recursive: true }); dirMade = true; }
        appendFileSync(file, JSON.stringify(rec) + "\n");
      } catch { /* best-effort */ }
    });
    res.locals.clientGone = delivery.gone;
    next();
  };
}

// Typical time to answer a paid call, per service: the median `ms` of the operator's most recent `last` served
// paid calls (`own: true`, status 200) in the log, none older than `days`. Recent calls only, so the figure follows
// a change in speed instead of averaging it away. A service with fewer than `min` such calls has no figure.
// → { ask: 4200, ... }
export function typicalLatency(lines, { now = Date.now(), days = 30, min = 5, last = 20 } = {}) {
  const since = Math.floor(now / 1000) - days * 86400, by = {};
  for (const r of lines) {
    if (!r || r.own !== true || r.status !== 200 || !Number.isFinite(r.ms) || !(r.ts >= since) || !String(r.route).startsWith("call:")) continue;
    (by[r.route.slice(5)] ??= []).push(r);
  }
  const out = {};
  for (const [svc, calls] of Object.entries(by)) {
    if (calls.length < min) continue;
    const v = calls.sort((a, b) => a.ts - b.ts).slice(-last).map((r) => r.ms).sort((a, b) => a - b); // the sort is stable: equal times keep log order
    out[svc] = Math.round(v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2);
  }
  return out;
}

// The same, read from the log file. A log that cannot be read gives no figures.
export function typicalLatencyFromFile(file = requestLogPath(), opts) {
  try {
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
    return typicalLatency(lines, opts);
  } catch { return {}; }
}
