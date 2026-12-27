// Was the answer sent? A buyer's payment is settled after the service has answered and before the answer goes
// out. A buyer who has gone by then would pay for an answer nobody receives (seen on mainnet, 2026-12-27: a call
// that took 16 s, a settled payment, and no response sent). So:
//   • a paid call whose connection has closed is not settled: the handler answers CLIENT_GONE (a >=400 status
//     cancels the settlement) and the request log says GONE_NOT_CHARGED;
//   • an answer that still fails to go out after its payment settled (the connection closed during or after the
//     settlement) is logged as UNSENT_AFTER_SETTLEMENT and written to the undelivered list, where the operator's
//     refund watch finds it.
// The router sees its own connection only. Behind a proxy that is the proxy's connection to the router: a proxy
// that closes it when the buyer goes is seen here; a buyer who vanishes after the proxy took the answer is not.
import { mkdirSync, appendFileSync } from "node:fs";
import { dirname } from "node:path";

export const CLIENT_GONE = 499; // "client closed request": not a standard status, widely used with this meaning
export const GONE_NOT_CHARGED = "client disconnected before delivery, not charged";
export const UNSENT_AFTER_SETTLEMENT = "response not sent after settlement";
export const CLIENT_DISCONNECTED = "client disconnected";

// Calls `done({ sent })` once: sent is true when the whole answer was handed to the connection, false when the
// answer was ready and the connection had closed. Returns { gone() }: has the connection closed with the answer
// not yet sent? Mount it before anything that wraps `res.end`, so that it sees the real end.
export function watchDelivery(res, done) {
  let gone = false, ended = false, told = false;
  const tell = (sent) => { if (!told) { told = true; done({ sent }); } };
  const end = res.end;
  res.end = function (...args) {
    ended = true;
    const out = end.apply(this, args);
    if (gone) tell(false);
    return out;
  };
  res.on("finish", () => tell(true));
  res.on("close", () => {
    if (res.writableFinished) return;
    gone = true;
    if (ended) tell(false);
  });
  return { gone: () => gone };
}

// The settlement a response carries, from its PAYMENT-RESPONSE header: { transaction, network }, or null when the
// response carries none or it did not succeed.
export function settlementOf(getHeader) {
  try {
    const s = JSON.parse(Buffer.from(String(getHeader("payment-response") ?? getHeader("x-payment-response")), "base64").toString("utf8"));
    if (s?.success !== true || typeof s.transaction !== "string" || !/^(0x)?[0-9a-fA-F]{16,128}$/.test(s.transaction)) return null;
    return { transaction: s.transaction, ...(typeof s.network === "string" && /^[a-z0-9]+:[A-Za-z0-9]{1,40}$/.test(s.network) ? { network: s.network } : {}) };
  } catch { return null; }
}

// Why an answer that was not sent was not sent, and whether a payment was taken for it.
//   → { undelivered, settlement? }  settlement is there only when the buyer was charged.
export function unsentOutcome({ paid, status, noted, getHeader }) {
  if (noted) return { undelivered: noted };
  const settlement = paid && status < 400 ? settlementOf(getHeader) : null;
  return settlement ? { undelivered: UNSENT_AFTER_SETTLEMENT, settlement } : { undelivered: CLIENT_DISCONNECTED };
}

// The undelivered list: one line per settled payment whose answer was not sent — the time, the service and the
// settlement transaction, which is what a refund needs. Nothing else about the caller is written.
export const undeliveredPath = (env = process.env) => env.UNDELIVERED_LOG || `${env.HOME}/.k402/router-undelivered.jsonl`;
export function logUndelivered({ route, settlement, now = Date.now(), file = undeliveredPath() }) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify({ ts: Math.floor(now / 1000), service: String(route).replace(/^call:/, ""), ...settlement }) + "\n");
  } catch { /* best-effort */ }
}
