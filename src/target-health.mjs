// Can each Base target be bought right now? Two things are known without charging anyone:
//   1. the free check — an unpaid request to the target, as a payer would send it. It must answer
//      402 with an offer the router can pay: the "exact" scheme, on the router's network, at no more
//      than the target's listed price. This catches a target that is down, has raised its price, or
//      has moved to a scheme the router does not speak. It cannot catch a target that takes the
//      payment and then fails.
//   2. the paid calls themselves — a target whose last `failAfter` paid calls all failed is taken
//      off until the router is restarted (restart, then make one paid call to it yourself).
// The index page publishes the result (outboundTargetStatus); the collecting gateways' backend reads
// it and refuses a call to a target that is off, before any KAS is asked.
import { buildTargetUrl } from "./services.mjs";

// The offers in a 402: x402 v2 carries them in the PAYMENT-REQUIRED header, v1 in the JSON body.
export function offersOf(header, bodyText) {
  for (const read of [() => JSON.parse(Buffer.from(header, "base64").toString("utf8")), () => JSON.parse(bodyText)]) {
    try { const a = read()?.accepts; if (Array.isArray(a)) return a; } catch { /* try the next place */ }
  }
  return null;
}

// null when the unpaid answer is an offer the router can pay; otherwise what is wrong with it.
export function offerProblem({ status, offers }, maxUsd, network) {
  if (status !== 402) return `answered ${status} to an unpaid request, not 402`;
  if (!offers) return "its 402 carries no offer that can be read";
  const usable = offers.filter((o) => o?.scheme === "exact" && o?.network === network);
  if (!usable.length) return `no 'exact' offer on ${network} (offers: ${[...new Set(offers.map((o) => `${o?.scheme} on ${o?.network}`))].join(", ") || "none"})`;
  const usd = Math.min(...usable.map((o) => Number(o.amount ?? o.maxAmountRequired) / 1e6)); // USDC has 6 decimals
  if (!(usd >= 0)) return "its offer names no amount";
  if (usd > maxUsd + 1e-9) return `asks $${usd} a call, above its listed $${maxUsd}`;
  return null;
}

// One unpaid request to a target, built from its `probe` example input. → { ok, reason? }
export async function probeTarget(t, { network, fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
  const { body, ...params } = t.probe || {};
  const init = { method: t.method || "GET", signal: AbortSignal.timeout(timeoutMs) };
  if (init.method === "POST") { init.headers = { "content-type": "application/json" }; init.body = JSON.stringify(body ?? {}); }
  try {
    const r = await fetchImpl(buildTargetUrl(t, params), init);
    const text = await r.text().catch(() => "");
    const problem = offerProblem({ status: r.status, offers: offersOf(r.headers.get("payment-required") || "", text) }, t.usd, network);
    return problem ? { ok: false, reason: problem } : { ok: true };
  } catch {
    return { ok: false, reason: "did not answer an unpaid request" };
  }
}

// What the router answers its caller when a paid Base call did not return a result. 424, not a
// 5xx: the collecting gateway tries a 5xx a second time, and a second try would pay a second time.
export const FAILED_BASE_CALL = 424;
export const served = (base) => base?.status >= 200 && base?.status < 300;

// opts: { targets, network, fetchImpl, now, everyMs, retryMs, failAfter }
export function createTargetHealth(opts) {
  const { targets, network, fetchImpl } = opts;
  const now = opts.now ?? Date.now;
  const everyMs = opts.everyMs ?? 10 * 60_000; // a target that passed is asked again this often
  const retryMs = opts.retryMs ?? 60_000;       // one that did not, this often
  const failAfter = opts.failAfter ?? 2;
  const checks = {};  // name -> { ok, reason?, at }
  const streak = {};  // name -> paid calls failed in a row

  // Ask every target that is due. Called on a short timer; most calls do nothing.
  async function probeDue() {
    await Promise.all(Object.entries(targets).map(async ([name, t]) => {
      const c = checks[name];
      if (c && now() - c.at < (c.ok ? everyMs : retryMs)) return;
      checks[name] = { ...(await probeTarget(t, { network, fetchImpl })), at: now() };
    }));
  }

  // Record how a paid call to `name` ended.
  function paid(name, ok) { streak[name] = ok ? 0 : (streak[name] ?? 0) + 1; }

  function status() {
    return Object.fromEntries(Object.keys(targets).map((name) => {
      const c = checks[name];
      if ((streak[name] ?? 0) >= failAfter) return [name, { ok: false, reason: `its last ${streak[name]} paid calls failed` }];
      if (!c) return [name, { ok: false, reason: "not checked yet" }];
      return [name, { ok: c.ok, ...(c.ok ? {} : { reason: c.reason }), checkedAt: new Date(c.at).toISOString() }];
    }));
  }

  return { probeDue, paid, status };
}

// The alerts for the index page's outboundTargetStatus: one per target that is off. Returns [{ key, text }].
export function targetAlerts(status) {
  return Object.entries(status || {})
    .filter(([, s]) => s && s.ok === false && s.reason !== "not checked yet")
    .map(([name, s]) => ({ key: `base-target-off-${name}`, text: `🔴 Base target '${name}' is OFF (refused before payment) — ${s.reason}` }));
}
