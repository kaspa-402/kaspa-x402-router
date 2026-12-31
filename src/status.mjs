// GET /status: whether each service would be offered for payment now, and how long it typically takes. Built
// only from what the router already knows: the last answer of each gateway's offer check (upstream.mjs, read
// with `peek`, which asks nothing), the switch-offs, the KAS-USD rate, the router's own payout limit for the
// day, and the typical latency from the request log. A visitor never causes a request to a gateway. The answer
// is kept for `ttlMs`, so a burst of visitors costs one build.

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

// ids: the services sold; off: Set of switched-off ids; urlOf(id): the gateway URL; peek(url) → { at, result } |
// undefined; quoting: whether the rate is usable; dayLimitReached(id) → bool (only asked while quoting);
// latency: id → ms.
export function statusBody({ ids, off, urlOf, peek, quoting, dayLimitReached, latency, now }) {
  const services = {};
  for (const id of ids) {
    const seen = peek(urlOf(id));
    const s = { ready: null, typicalLatencyMs: Number.isFinite(latency?.[id]) ? Math.round(latency[id]) : null, checkedAt: iso(seen?.at) };
    if (off.has(id)) Object.assign(s, { ready: false, reason: "switched off" });
    else if (!quoting) Object.assign(s, { ready: false, reason: "the router is not quoting: no usable KAS-USD rate" });
    else if (dayLimitReached(id)) Object.assign(s, { ready: false, reason: "the router's payout limit for the day is reached" });
    else if (seen) Object.assign(s, seen.result.ok ? { ready: true } : { ready: false, reason: seen.result.reason });
    services[id] = s;
  }
  return { now: iso(now), quoting, services };
}

// build() → body; the same body for `ttlMs`.
export function cachedStatus(build, { ttlMs = 30_000, now = Date.now } = {}) {
  let at = -Infinity, body;
  return () => {
    if (now() - at >= ttlMs) { body = build(); at = now(); }
    return body;
  };
}
