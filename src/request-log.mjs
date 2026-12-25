// A record of the requests the router answers, so "did anyone come, and what happened" has an
// answer. One JSON line per request to the paid routes and the discovery files:
//   { ts, route, status, paid, network, refused }
// `refused` is there only when a payment was refused: at which stage and why (refused-payment.mjs).
// `route` is the service, never the query: no question, address or other input is kept. Nothing
// about the caller is kept either: no IP address, no wallet address, no user agent.
import { mkdirSync, appendFileSync } from "node:fs";
import { dirname } from "node:path";

export const requestLogPath = (env = process.env) => env.REQUEST_LOG || `${env.HOME}/.k402/router-requests.jsonl`;

// What is logged under which name; null for paths that are not logged.
export function routeOf(path, query = {}, services = {}) {
  if (path === "/openapi.json" || path === "/llms.txt" || path === "/") return path;
  if (path === "/outbound") return "outbound";
  const m = /^\/call(?:\/([^/]+))?\/?$/.exec(path);
  if (!m) return null;
  const id = m[1] ?? query.service;
  if (id === undefined) return "call:(none)";
  return Object.hasOwn(services, id) ? `call:${id}` : "call:(unknown)";
}

// The payment header of x402 v2, or v1's: its presence, and for v2 the network the buyer chose.
export function paymentOf(headers = {}) {
  const raw = headers["payment-signature"] ?? headers["x-payment"];
  if (!raw) return { paid: false };
  let network;
  try { network = JSON.parse(Buffer.from(String(raw), "base64").toString("utf8"))?.accepted?.network; } catch { /* not decodable: still a payment attempt */ }
  return typeof network === "string" && /^[a-z0-9]+:[A-Za-z0-9]{1,40}$/.test(network) ? { paid: true, network } : { paid: true };
}

export function requestRecord({ path, query, headers, status, now = Date.now(), services, refused }) {
  const route = routeOf(path, query, services);
  if (!route) return null;
  return { ts: Math.floor(now / 1000), route, status, ...paymentOf(headers), ...(refused ? { refused } : {}) };
}

// Express middleware. A log that cannot be written never fails a request.
export function requestLogger({ file = requestLogPath(), services }) {
  let dirMade = false;
  return (req, res, next) => {
    const path = req.path, query = req.query; // as they are now: routers may rewrite them later
    res.on("finish", () => {
      const rec = requestRecord({ path, query, headers: req.headers, status: res.statusCode, services, refused: res.locals?.refused });
      if (!rec) return;
      try {
        if (!dirMade) { mkdirSync(dirname(file), { recursive: true }); dirMade = true; }
        appendFileSync(file, JSON.stringify(rec) + "\n");
      } catch { /* best-effort */ }
    });
    next();
  };
}
