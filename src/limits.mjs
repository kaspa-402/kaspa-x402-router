// Limits on what the router pays out. Each corridor has a limit per call and a limit per UTC day,
// both in USD. Every payout the router is about to make is written to a ledger file first and counts
// from then on, whether or not it goes through: a payout that failed half-way may still have moved
// value, so it is not given back to the day's allowance. The ledger survives a restart.
//   inbound  — KAS the router pays to Kaspa gateways (valued in USD at the rate it quoted)
//   outbound — USDC the router pays to Base services
import { mkdirSync, appendFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export const CORRIDORS = ["inbound", "outbound"];
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10); // UTC day

export class LimitExceeded extends Error {
  constructor(kind, message) { super(message); this.name = "LimitExceeded"; this.kind = kind; }
}

// Read the limits from the environment. Defaults are deliberately small.
export function limitsFromEnv(env = process.env) {
  const n = (k, d) => { const v = Number(env[k] ?? d); if (!(v >= 0)) throw new Error(`${k} must be a number ≥ 0`); return v; };
  return {
    inbound: { perCallUsd: n("LIMIT_INBOUND_CALL_USD", "0.50"), perDayUsd: n("LIMIT_INBOUND_DAY_USD", "5") },
    outbound: { perCallUsd: n("LIMIT_OUTBOUND_CALL_USD", "1.50"), perDayUsd: n("LIMIT_OUTBOUND_DAY_USD", "3") },
  };
}

export const ledgerPath = (env = process.env) => env.PAYOUT_LEDGER || `${env.HOME}/.k402/router-payouts.jsonl`;

// Sum the ledger's payouts for one UTC day, per corridor. A line that cannot be read is skipped.
export function spentOn(file, day) {
  const out = Object.fromEntries(CORRIDORS.map((c) => [c, 0]));
  let text = "";
  try { text = readFileSync(file, "utf8"); } catch { return out; }
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const r = JSON.parse(line);
      if (r.day === day && r.corridor in out && r.usd > 0) out[r.corridor] += r.usd;
    } catch { /* skip */ }
  }
  return out;
}

// opts: { file, limits, now }
export function createLimiter(opts) {
  const { file, limits } = opts;
  const now = opts.now ?? Date.now;
  let day = dayOf(now());
  let spent = spentOn(file, day);
  const roll = () => { const d = dayOf(now()); if (d !== day) { day = d; spent = spentOn(file, day); } };

  // Would a payout of `usd` in `corridor` be allowed now? Returns null, or the LimitExceeded.
  function check(corridor, usd) {
    roll();
    const l = limits[corridor];
    if (!l) throw new Error(`unknown corridor '${corridor}'`);
    if (!(usd > 0)) throw new Error("payout must be > 0");
    if (usd > l.perCallUsd + 1e-9) return new LimitExceeded("call", `${corridor} payout $${usd.toFixed(4)} is over the per-call limit $${l.perCallUsd}`);
    if (spent[corridor] + usd > l.perDayUsd + 1e-9) return new LimitExceeded("day", `${corridor} payouts today $${spent[corridor].toFixed(4)} + $${usd.toFixed(4)} would pass the daily limit $${l.perDayUsd}`);
    return null;
  }

  // Record a payout that is about to be made. Throws LimitExceeded, or the write error: a payout
  // that cannot be recorded is not made.
  function reserve(corridor, usd, meta = {}) {
    const no = check(corridor, usd);
    if (no) throw no;
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify({ ts: Math.floor(now() / 1000), day, corridor, usd, ...meta }) + "\n");
    spent[corridor] += usd;
  }

  function status() {
    roll();
    return Object.fromEntries(CORRIDORS.map((c) => [c, { ...limits[c], spentTodayUsd: Number(spent[c].toFixed(6)), day }]));
  }

  return { check, reserve, status };
}

// What the alerter says about a day's payouts: one alert per corridor at `warnAt` of the daily limit
// and another at the limit itself. Returns [{ key, text }].
export function limitAlerts(spent, limits, warnAt = 0.8) {
  const out = [];
  for (const c of CORRIDORS) {
    const day = limits[c].perDayUsd;
    if (!(day > 0)) continue;
    const s = spent[c] ?? 0;
    if (s >= day - 1e-9) out.push({ key: `limit-${c}-reached`, text: `🔴 ${c} payouts reached the daily limit — $${s.toFixed(2)} of $${day}; the router refuses further ${c} calls until 00:00 UTC` });
    else if (s >= day * warnAt) out.push({ key: `limit-${c}-near`, text: `🟠 ${c} payouts near the daily limit — $${s.toFixed(2)} of $${day}` });
  }
  return out;
}
