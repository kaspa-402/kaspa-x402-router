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
// Every settlement also goes, with its payer and nonce, on a private list (SETTLEMENT_FAILED_LIST, mode 0600) the
// moment it is asked ("settling", written and fsync'd before the facilitator is called). It leaves the list when the
// settlement confirms; a failed one stays, marked "failed". So the list holds only settlements whose outcome the router
// does not know: failed ones, and ones a crash or restart cut off while settling. The operator's on-chain check reads
// it to see whether each authorization was used anyway. That file stays on the operator's machine; nothing in it is
// logged or answered. Entries leave it PRUNE_MARGIN_S after their authorization expires.
import { createHash } from "node:crypto";
import { openSync, writeSync, readSync, fstatSync, fsyncSync, closeSync, renameSync, readFileSync, mkdirSync, chmodSync } from "node:fs";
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

// The private list: one JSON line per settlement whose outcome is not known. Only this process writes it, and every
// write is synchronous, so a rewrite never races an append. A line that does not parse (say, half written when the
// process died mid-append) is skipped when reading and kept, as it was, on every rewrite: one bad line never hides or
// removes the others. Only a missing file reads as empty; any other read error is thrown.
function privateList(path, now) {
  const id = (e) => `${e.network}|${e.payer}|${e.nonce}`;
  const rows = () => {
    let text;
    try { text = readFileSync(path, "utf8"); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
    return text.split("\n").filter((raw) => raw.trim() !== "").map((raw) => {
      try { const v = JSON.parse(raw); return { raw, v: v && typeof v === "object" && !Array.isArray(v) ? v : null }; } catch { return { raw, v: null }; }
    });
  };
  const row = (v) => ({ raw: JSON.stringify(v), v });
  const write = (rs) => { writeAtomic(path, rs.map((r) => r.raw + "\n").join("")); try { chmodSync(path, 0o600); } catch { /* made 0600 */ } };
  const other = (auth) => (r) => !r.v || id(r.v) !== id(auth);   // bad lines always stay
  const line = (auth, state, extra = {}) => ({ state, ts: now(), network: auth.network, asset: auth.asset, payer: auth.payer,
    nonce: auth.nonce, validBefore: auth.validBefore, resource: auth.resource, ...extra });
  return {
    // Appended and fsync'd before the settlement is asked: a crash after this leaves it for the on-chain check. If the
    // file ends in an unfinished line, a newline goes first, so the new line starts clean.
    settling(auth) {
      mkdirSync(dirname(path), { recursive: true });
      const fd = openSync(path, "a+", 0o600);
      try {
        const size = fstatSync(fd).size;
        let lead = "";
        if (size > 0) { const b = Buffer.alloc(1); readSync(fd, b, 0, 1, size - 1); if (b[0] !== 0x0a) lead = "\n"; }
        writeSync(fd, lead + JSON.stringify(line(auth, "settling")) + "\n");
        fsyncSync(fd);
      } finally { closeSync(fd); }
      try { chmodSync(path, 0o600); } catch { /* made 0600 */ }
    },
    // Confirmed: nothing left to check, so it leaves the list.
    settled(auth) {
      const rs = rows();
      const left = rs.filter(other(auth));
      if (left.length !== rs.length) write(left);
    },
    // Not confirmed: its "settling" line becomes one "failed" line.
    failed(auth, reason) { write([...rows().filter(other(auth)), row(line(auth, "failed", { reason }))]); },
    prune(margin, maxKeep) {
      const t = now();
      const rs = rows();
      const left = rs.filter((r) => !r.v || (r.v.validBefore ?? (r.v.ts + maxKeep)) + margin >= t);
      if (left.length !== rs.length) write(left);
      return rs.length - left.length;
    },
    read: () => rows().filter((r) => r.v).map((r) => r.v),
    unreadable: () => rows().filter((r) => !r.v).length,
  };
}

// file: where the durable states live (null: memory only, for tests). failedList: the private list, or null.
export function createPaymentRecord({ file = null, failedList = null, now = () => Math.floor(Date.now() / 1000) } = {}) {
  let entries = {};
  if (file) {
    try { entries = JSON.parse(readFileSync(file, "utf8")).entries ?? {}; } catch { entries = {}; }
  }
  const list = failedList ? privateList(failedList, now) : null;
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
    settling(auth) { if (!auth) return; put(auth, "settling"); list?.settling(auth); },
    settled(auth) { if (!auth) return; put(auth, "settled"); list?.settled(auth); },
    failed(auth, { reason = null } = {}) {
      if (!auth) return;
      put(auth, "failed");
      list?.failed(auth, reason);
    },
    prune() { const n = prune(); if (n) save(); list?.prune(PRUNE_MARGIN_S, MAX_KEEP_S); return n; },
    privateList: () => list?.read() ?? [],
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
