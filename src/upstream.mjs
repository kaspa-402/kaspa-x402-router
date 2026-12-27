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

// Would the Kaspa service refuse this input? The gateways refuse an input they cannot serve before asking for
// payment: 400 with { error: "bad_input", detail } (an address of the wrong kind, a question that is not about
// Kaspa). The router asks the gateway the buyer's own request, unpaid, and passes such a refusal on, so the buyer
// is told why and is never asked to pay for it. Only that answer counts: anything else (the 402 offer, an outage)
// is not a refusal of the input, and availability is the other check's business. Answers are kept for a short
// time, so the unpaid request and the paid one that follows it ask once.
// opts: { fetchImpl, now, ttlMs, timeoutMs, max }
export function createInputCheck(opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const ttlMs = opts.ttlMs ?? 30_000;
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const max = opts.max ?? 500;
  const seen = new Map(); // url → { at, detail }

  // → null, or the gateway's reason for refusing the input
  return async function refusal(url) {
    const hit = seen.get(url);
    if (hit && now() - hit.at < ttlMs) return hit.detail;
    let detail = null;
    try {
      const r = await fetchImpl(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      if (r.status === 400) {
        const body = await r.json().catch(() => null);
        if (body?.error === "bad_input") detail = tidy(body.detail) ?? "the input cannot be served";
      }
    } catch { /* no answer: not a refusal of the input */ }
    if (seen.size >= max) seen.delete(seen.keys().next().value);
    seen.set(url, { at: now(), detail });
    return detail;
  };
}

// One line of plain text, fit to show a buyer.
const tidy = (text) => String(text ?? "").replace(/[^\x20-\x7e\u00a0-\uffff]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) || null;

// The gateway URL for a buyer's request: the service's declared parameters only, and null when none is given
// (an unpaid probe without input has nothing to refuse).
export function gatewayRequestUrl(serviceUrl, info, query = {}) {
  const given = Object.keys(info?.params ?? {}).filter((name) => String(query?.[name] ?? "").trim() !== "");
  if (!given.length) return null;
  return `${serviceUrl}?${new URLSearchParams(given.map((name) => [name, String(query[name])]))}`;
}

// What the buyer is told.
export const badInputAnswer = (reason) => ({ ok: false, error: "this request cannot be served — you were not charged", reason });
