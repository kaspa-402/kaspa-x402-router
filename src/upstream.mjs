// Is the Kaspa service behind a router service taking calls right now? The router asks the
// service's gateway for its offer, unpaid: a 402 means it is selling; anything else (503 when the
// gateway is switched off or its backend is not ready, an error, no answer) means it is not, and the
// router then answers 503 itself instead of asking a buyer to pay. The answer is kept for a short
// time so a burst of calls does not become a burst of probes.
//
// SERVICES_OFF (comma-separated ids) switches services off by hand, whatever the gateway says.

export function servicesOff(env = process.env) {
  return new Set((env.SERVICES_OFF || "").split(",").map((s) => s.trim()).filter(Boolean));
}

// opts: { fetchImpl, now, ttlMs, timeoutMs }
export function createUpstreamCheck(opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const ttlMs = opts.ttlMs ?? 30_000;
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const seen = new Map(); // url → { at, result }

  // → { ok: true } | { ok: false, reason }
  return async function selling(url) {
    const hit = seen.get(url);
    if (hit && now() - hit.at < ttlMs) return hit.result;
    let result;
    try {
      const r = await fetchImpl(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      result = r.status === 402 ? { ok: true } : { ok: false, reason: `the Kaspa service answered ${r.status}` };
    } catch {
      result = { ok: false, reason: "the Kaspa service did not answer" };
    }
    seen.set(url, { at: now(), result });
    return result;
  };
}
