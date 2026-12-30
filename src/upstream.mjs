// Is the Kaspa service behind a router service taking calls right now? The router asks the
// service's gateway for its offer, unpaid: a 402 means it is selling; anything else (503 when the
// gateway is switched off or its backend is not ready, an error, no answer) means it is not, and the
// router then answers 503 itself instead of asking a buyer to pay. The answer is kept for a minute
// so a burst of calls does not become a burst of probes: each probe costs the gateway storage
// requests, and the gateways share a fixed number of those a day.
//
// SERVICES_OFF (comma-separated ids) switches services off by hand, whatever the gateway says.
import { outcome } from "./outcomes.mjs";

export function servicesOff(env = process.env) {
  return new Set((env.SERVICES_OFF || "").split(",").map((s) => s.trim()).filter(Boolean));
}

// opts: { fetchImpl, now, ttlMs, timeoutMs }
export function createUpstreamCheck(opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const ttlMs = opts.ttlMs ?? 60_000;   // at most one question a minute per service: 1,440 a day each
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const seen = new Map(); // url → { at, result }

  // → { ok: true } | { ok: false, reason }
  async function selling(url) {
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
  }
  // The last answer and when it came, without asking: what /status shows. → { at, result } | undefined
  selling.peek = (url) => seen.get(url);
  // Ask again only the services whose last answer is older than `maxAgeMs`: a service buyers are calling is
  // already fresh, so this adds questions only for the quiet ones, at most one per service per `maxAgeMs`.
  selling.refreshOlderThan = (urls, maxAgeMs) =>
    Promise.all(urls.filter((u) => !(now() - (seen.get(u)?.at ?? -Infinity) < maxAgeMs)).map((u) => selling(u)));
  return selling;
}

// Would the Kaspa service refuse this input? The gateways refuse an input they cannot serve before asking for
// payment: 400 with { error: "bad_input", detail } (an address of the wrong kind, a question that is not about
// Kaspa). The router asks the gateway the buyer's own request, unpaid, and passes such a refusal on, so the buyer
// is told why and is never asked to pay for it. Only that answer counts: anything else (the 402 offer, an outage)
// is not a refusal of the input, and availability is the other check's business. Answers are kept for a short
// time, so the unpaid request and the paid one that follows it ask once.
// Every such question costs the gateway storage requests, of which all gateways together have a fixed number a
// day, so the check has a budget: at most `perMinute` and `perDay` questions (the day is the UTC day, as the
// gateways' allowance is). When the budget is spent the input is simply not checked: the buyer is offered the
// call as before, and an input the service refuses is then refused when the router tries to pay for it, still at
// no charge. A flood of requests with input can therefore cost no more than the budget.
// opts: { fetchImpl, now, ttlMs, timeoutMs, max, perMinute, perDay }
export function createInputCheck(opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const ttlMs = opts.ttlMs ?? 300_000;
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const max = opts.max ?? 500;
  const perMinute = opts.perMinute ?? 30;
  const perDay = opts.perDay ?? 2_000;
  const seen = new Map(); // url → { at, detail }
  const used = { minute: -1, inMinute: 0, day: -1, inDay: 0, skippedInDay: 0 };

  // true when one more question may be asked now; counts it
  function spend() {
    const t = now(), minute = Math.floor(t / 60_000), day = Math.floor(t / 86_400_000);
    if (minute !== used.minute) { used.minute = minute; used.inMinute = 0; }
    if (day !== used.day) { used.day = day; used.inDay = 0; used.skippedInDay = 0; }
    if (used.inMinute >= perMinute || used.inDay >= perDay) { used.skippedInDay++; return false; }
    used.inMinute++; used.inDay++;
    return true;
  }

  // → null, or the gateway's reason for refusing the input
  async function refusal(url) {
    const hit = seen.get(url);
    if (hit && now() - hit.at < ttlMs) return hit.detail;
    if (!spend()) return null;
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
  }
  // What the budget stands at, for the index page: { askedToday, skippedToday, perDay, perMinute }
  refusal.usage = () => {
    const today = Math.floor(now() / 86_400_000) === used.day;
    return { askedToday: today ? used.inDay : 0, skippedToday: today ? used.skippedInDay : 0, perDay, perMinute };
  };
  return refusal;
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
export const badInputAnswer = (reason) => ({ ok: false, error: "this request cannot be served — you were not charged", reason, ...outcome("bad_input") });
