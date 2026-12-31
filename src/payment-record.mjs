// Which payment authorizations this router has settled, or is settling, so that the same payment sent again is
// answered truthfully: "the earlier request with this payment was charged" rather than a bare refusal (seen on
// mainnet, 2026-12-29: the same payment sent twice, a second apart; the second was refused and told nothing).
//
// An authorization is known by a hash of (network, asset, payer, nonce): the record holds no address, so the router
// still keeps nothing about callers. States: "settling" (the settlement was asked of the facilitator), then
// "settled" or "failed" (it did not confirm). These are written to PAYMENT_RECORD_FILE (atomically, fsync'd) before
// the router goes on, so they survive a restart. A request still in the paid handler holds a claim in memory only: a
// restart ends that request before its settlement is asked (the x402 middleware settles after the handler), so the
// claim has nothing left to protect.
//
// An entry is kept until its authorization expires (validBefore; at most MAX_KEEP_S ahead) plus PRUNE_MARGIN_S:
// after that the token contract itself refuses the authorization, and the facilitator's refusal says so.
//
// Every failed settlement also goes, with its payer and nonce, on a private list (SETTLEMENT_FAILED_LIST, mode 0600):
// the operator's on-chain check reads it to see whether the authorization was used anyway. That file stays on the
// operator's machine; nothing in it is logged or answered.
import { createHash } from "node:crypto";
import { openSync, writeSync, fsyncSync, closeSync, renameSync, readFileSync, mkdirSync, appendFileSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

export const PRUNE_MARGIN_S = 24 * 3600;
export const MAX_KEEP_S = 30 * 24 * 3600;

// The authorization in a payment payload (the decoded PAYMENT-SIGNATURE / X-PAYMENT header, or the payload the x402
// server hands its hooks), or null when it carries none this router can key.
export function authorizationOf(p) {
  const a = p?.payload?.authorization ?? p?.payload?.permit2Authorization;
  const network = p?.accepted?.network ?? p?.network;
  const nonce = a?.nonce ?? a?.witness?.nonce;
  if (typeof network !== "string" || typeof a?.from !== "string" || nonce === undefined || nonce === null) return null;
  const asset = String(p?.accepted?.asset ?? a?.permitted?.token ?? "").toLowerCase();
  const payer = a.from.toLowerCase();
  const n = String(nonce).toLowerCase();
  const validBefore = Number(a.validBefore ?? a.deadline);
  return {
    key: createHash("sha256").update([network, asset, payer, n].join("|")).digest("hex"),
    network, asset, payer, nonce: n, validBefore: Number.isFinite(validBefore) ? validBefore : null,
    resource: typeof p?.resource?.url === "string" ? p.resource.url : null,
  };
}

export function authorizationOfHeader(headers = {}) {
  const raw = headers["payment-signature"] ?? headers["x-payment"];
  if (!raw) return null;
  try { return authorizationOf(JSON.parse(Buffer.from(String(raw), "base64").toString("utf8"))); } catch { return null; }
}

function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, "w", 0o600);
  try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
  try { const d = openSync(dirname(file), "r"); try { fsyncSync(d); } finally { closeSync(d); } } catch { /* a directory fsync is not offered everywhere */ }
}

// file: where the durable states live (null: memory only, for tests). failedList: the private list, or null.
export function createPaymentRecord({ file = null, failedList = null, now = () => Math.floor(Date.now() / 1000) } = {}) {
  let entries = {};
  if (file) {
    try { entries = JSON.parse(readFileSync(file, "utf8")).entries ?? {}; } catch { entries = {}; }
  }
  const claims = new Map(); // key → token, for requests still in the handler (memory only)
  let nextToken = 1;

  const expiry = (validBefore) => Math.min(validBefore ?? Infinity, now() + MAX_KEEP_S);
  const save = () => { if (file) writeAtomic(file, JSON.stringify({ entries })); };
  function prune() {
    const t = now();
    let gone = 0;
    for (const [k, e] of Object.entries(entries)) if (e.exp + PRUNE_MARGIN_S < t) { delete entries[k]; gone++; }
    return gone;
  }
  function put(auth, state) {
    prune();
    entries[auth.key] = { state, exp: expiry(auth.validBefore), at: now() };
    save();
  }

  return {
    // "settling" | "settled" | "failed" | "in_handler" | null
    stateOf(key) {
      if (!key) return null;
      if (entries[key]) return entries[key].state;
      return claims.has(key) ? "in_handler" : null;
    },
    // A paid request takes its authorization before it goes on; null when another request has it (see stateOf).
    claim(auth) {
      if (!auth || entries[auth.key] || claims.has(auth.key)) return null;
      const token = nextToken++;
      claims.set(auth.key, token);
      return token;
    },
    // When the request is over: its claim ends (a settlement, if there was one, is in `entries` by then).
    release(auth, token) {
      if (auth && claims.get(auth.key) === token) claims.delete(auth.key);
    },
    settling(auth) { if (auth) put(auth, "settling"); },
    settled(auth) { if (auth) put(auth, "settled"); },
    failed(auth, { reason = null } = {}) {
      if (!auth) return;
      put(auth, "failed");
      if (failedList) {
        mkdirSync(dirname(failedList), { recursive: true });
        appendFileSync(failedList, JSON.stringify({ ts: now(), network: auth.network, asset: auth.asset, payer: auth.payer,
          nonce: auth.nonce, validBefore: auth.validBefore, resource: auth.resource, reason }) + "\n", { mode: 0o600 });
        try { chmodSync(failedList, 0o600); } catch { /* best effort: the file was made 0600 */ }
      }
    },
    prune() { const n = prune(); if (n) save(); return n; },
    size: () => Object.keys(entries).length,
  };
}

// Record every settlement on the x402 resource server: asked, confirmed, or not.
export function recordSettlements(resourceServer, record, { log = console.error } = {}) {
  resourceServer.onBeforeSettle(async ({ paymentPayload }) => { record.settling(authorizationOf(paymentPayload)); });
  resourceServer.onAfterSettle(async ({ paymentPayload, result }) => {
    const auth = authorizationOf(paymentPayload);
    if (result?.success === false) {
      record.failed(auth, { reason: String(result.errorReason ?? result.errorMessage ?? "").slice(0, 200) || null });
      log("settlement did not complete; the authorization is on the private list for the on-chain check");
    } else record.settled(auth);
  });
  resourceServer.onSettleFailure(async ({ paymentPayload, error }) => {
    record.failed(authorizationOf(paymentPayload), { reason: String(error?.message ?? error ?? "").slice(0, 200) || null });
    log("settlement failed; the authorization is on the private list for the on-chain check");
  });
}
