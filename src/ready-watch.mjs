// Watching the services' readiness, so a dead backend is noticed in minutes, not weeks. The backend
// answers GET <READY_BASE_URL>/ready/<check> with { ready, reason }. A check that has said "not
// ready" (or has not answered) for longer than READY_ALERT_AFTER_MIN becomes an alert; the alerter's
// usual rule then posts it once, again every few hours while it lasts, and once when it clears.
//   READY_BASE_URL=https://backend.example
//   READY_CHECKS=ask,embed,chat?model=fast,ghost      (a check is a service, optionally with a query)

export function readyChecks(env = process.env) {
  const base = (env.READY_BASE_URL || "").replace(/\/+$/, "");
  const checks = (env.READY_CHECKS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return { base, checks: base ? checks : [], afterMs: Number(env.READY_ALERT_AFTER_MIN ?? "15") * 60_000 };
}

// Ask every check once. → [{ check, ready, reason }]; no answer, or an answer that cannot be read,
// is "not ready" with a reason that says so.
export async function probeReady(base, checks, fetchImpl = fetch, timeoutMs = 10_000) {
  return Promise.all(checks.map(async (check) => {
    try {
      const r = await fetchImpl(`${base}/ready/${check}`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return { check, ready: false, reason: `readiness answered ${r.status}` };
      const j = await r.json();
      return j?.ready === true ? { check, ready: true } : { check, ready: false, reason: String(j?.reason ?? "not ready") };
    } catch {
      return { check, ready: false, reason: "readiness did not answer" };
    }
  }));
}

// Since when each check has been not ready. `prev` is the map from the last run; a check that is
// ready now, or is no longer watched, drops out.
export function notReadySince(prev, results, now) {
  const since = {};
  for (const r of results) if (!r.ready) since[r.check] = prev?.[r.check] ?? now;
  return since;
}

const span = (ms) => { const m = Math.floor(ms / 60_000); return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`; };

// The alerts: one per check that has been not ready for at least `afterMs`. The key names the check
// only, so the alert does not post again as its duration or its reason moves.
export function readyAlerts(since, results, now, afterMs = 15 * 60_000) {
  return results
    .filter((r) => !r.ready && now - (since[r.check] ?? now) >= afterMs)
    .map((r) => ({ key: `not-ready-${r.check}`, text: `🔴 service '${r.check}' NOT READY for ${span(now - since[r.check])} — ${r.reason}` }));
}
