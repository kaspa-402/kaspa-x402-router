// Alerting hook for the kaspa-x402-router. Watches the rebalancer status file, the router /health,
// the failed-settlement logs, the services' readiness (ready-watch.mjs), the outbound payer's USDC
// (usdc-watch.mjs) and the Base targets (target-health.mjs); notifies on a change (and on recovery), de-duped so it doesn't spam.
// Set ALERT_WEBHOOK in .env.mainnet (a Discord webhook or any endpoint that accepts {content}).
import { config } from "dotenv";
import fs from "node:fs";
import { decide } from "./alert-state.mjs";
import { limitsFromEnv, ledgerPath, spentOn, dayOf, limitAlerts } from "./limits.mjs";
import { readyChecks, probeReady, notReadySince, readyAlerts } from "./ready-watch.mjs";
import { usdcWatch, payerAddress, usdcBalance, usdcAlerts } from "./usdc-watch.mjs";
import { targetAlerts } from "./target-health.mjs";
config({ path: process.env.ENV_FILE || ".env.mainnet" });

const HOME = process.env.HOME;
const WEBHOOK = process.env.ALERT_WEBHOOK; // Discord-compatible ({content: msg})
const MIN = Number(process.env.MIN_UTXO_KAS || "8");
const ROUTER_HEALTH = process.env.ROUTER_HEALTH || "http://localhost:8527/health";
const STATUS = `${HOME}/.k402/rebalance-status.json`;
const FAILED = `${HOME}/.k402/router-failed-settlements.jsonl`;
const FAILED_OUTBOUND = `${HOME}/.k402/router-failed-outbound.jsonl`;
const UNDELIVERED = process.env.UNDELIVERED_LOG || `${HOME}/.k402/router-undelivered.jsonl`;
const STATE = `${HOME}/.k402/router-alert-state.json`;
const REPEAT_MS = Number(process.env.ALERT_REPEAT_HOURS || "6") * 3600_000; // an alert that lasts is posted again this often
const now = Math.floor(Date.now() / 1000);

// Each alert has a key (what is wrong) and a text (with the figures of this run). Posting is decided
// on the keys — see alert-state.mjs.
const alerts = [];
const alert = (key, text) => alerts.push({ key, text });

// router reachable?
let up = false;
try { up = !!(await (await fetch(ROUTER_HEALTH, { signal: AbortSignal.timeout(5000) })).json()).ok; } catch {}
if (!up) alert("router-down", `🔴 router DOWN — ${ROUTER_HEALTH} not responding`);

// Base targets the router has taken off (its index page; target-health.mjs)
if (up) {
  try {
    const page = await (await fetch(ROUTER_HEALTH.replace(/\/health$/, "/"), { signal: AbortSignal.timeout(5000) })).json();
    for (const a of targetAlerts(page.outboundTargetStatus)) alert(a.key, a.text);
  } catch { /* the index page not answering is the router-down alert's business */ }
}

// rebalancer health (from its status file)
try {
  const s = JSON.parse(fs.readFileSync(STATUS, "utf8"));
  const age = now - (s.ts || 0);
  if (age > 600) alert("rebalancer-stale", `🟠 rebalancer STALE — last run ${Math.round(age / 60)}m ago (timer stopped?)`);
  if (s.action === "starved") alert("loop-starved", "🔴 KAS loop STARVED — add KAS to the float (payer wallet)");
  if (s.payerLargestKas != null && s.payerLargestKas < MIN)
    alert("float-low", `🟠 payer float low — ${s.payerLargestKas.toFixed(2)} KAS < min ${MIN}`);
} catch { alert("rebalancer-status-missing", "🟠 rebalancer status file missing — is the rebalance timer running?"); }

// payouts against the daily limits (the router's ledger; limits.mjs)
try {
  for (const a of limitAlerts(spentOn(ledgerPath(), dayOf(Date.now())), limitsFromEnv())) alert(a.key, a.text);
} catch (e) { alert("limits-unreadable", `🟠 payout limits could not be read — ${String(e.message).slice(0, 120)}`); }

// the outbound payer's USDC (usdc-watch.mjs). A balance that cannot be read is said once, not guessed.
try {
  const w = usdcWatch();
  if (w.minUsd > 0 && w.token && w.rpcUrl) {
    const usd = await usdcBalance({ rpcUrl: w.rpcUrl, token: w.token, address: payerAddress(w.keyFile) });
    for (const a of usdcAlerts(usd, w.minUsd)) alert(a.key, a.text);
  }
} catch { alert("outbound-usdc-unreadable", "🟠 the outbound payer's USDC balance could not be read"); }

// KAS-leg failures (the buyer is not charged on these; see server.mjs)
let failedCount = 0;
try { failedCount = fs.readFileSync(FAILED, "utf8").trim().split("\n").filter(Boolean).length; } catch {}

// Base calls that failed after the customer's KAS was collected (server.mjs)
let failedOutboundCount = 0;
try { failedOutboundCount = fs.readFileSync(FAILED_OUTBOUND, "utf8").trim().split("\n").filter(Boolean).length; } catch {}

// answers not sent after the buyer's payment settled (delivery.mjs)
let undeliveredCount = 0;
try { undeliveredCount = fs.readFileSync(UNDELIVERED, "utf8").trim().split("\n").filter(Boolean).length; } catch {}

// previous state
let last = { keys: [], failedCount: 0 };
try { last = JSON.parse(fs.readFileSync(STATE, "utf8")); } catch {}
const newFails = failedCount - (last.failedCount || 0);
const newOutboundFails = failedOutboundCount - (last.failedOutboundCount ?? failedOutboundCount);
const newUndelivered = undeliveredCount - (last.undeliveredCount ?? undeliveredCount);

// services that have been not ready for too long (READY_BASE_URL / READY_CHECKS; none set = not watched)
let readySince = {};
try {
  const watch = readyChecks();
  if (watch.checks.length) {
    const results = await probeReady(watch.base, watch.checks);
    readySince = notReadySince(last.readySince, results, Date.now());
    for (const a of readyAlerts(readySince, results, Date.now(), watch.afterMs)) alert(a.key, a.text);
  }
} catch (e) { alert("ready-watch-failed", `🟠 the readiness watch could not run — ${String(e.message).slice(0, 120)}`); }
// a new failure is its own event: its key carries the count, so each batch posts once
if (newFails > 0) alert(`kas-leg-failures-${failedCount}`, `🟠 ${newFails} new KAS-leg failure(s) — buyer NOT charged (settlement auto-cancelled); check the target gateway (router-failed-settlements.jsonl)`);

if (newOutboundFails > 0) alert(`base-call-failures-${failedOutboundCount}`, `🔴 ${newOutboundFails} Base call(s) failed AFTER the customer's KAS was collected — the gateway's failure list has the payment(s); a refund may be owed (router-failed-outbound.jsonl)`);

if (newUndelivered > 0) alert(`undelivered-${undeliveredCount}`, `🔴 ${newUndelivered} paid answer(s) were NOT sent after the buyer's payment settled — a refund may be owed (router-undelivered.jsonl)`);

const { post, state } = decide(last, alerts, Date.now(), REPEAT_MS);
if (post) {
  const head = post === "reminder" ? "⚠️ **kaspa-x402-router** (still)" : "⚠️ **kaspa-x402-router**";
  const msg = alerts.length ? head + "\n" + alerts.map((a) => a.text).join("\n") : "✅ kaspa-x402-router recovered — all healthy";
  if (WEBHOOK) {
    try { await fetch(WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: msg }) }); }
    catch (e) { console.error("webhook post failed:", String(e).slice(0, 120)); }
  }
  try { fs.appendFileSync(`${HOME}/.k402/router-alerts.log`, `${new Date().toISOString()} ${msg.replace(/\n/g, " · ")}\n`); } catch {}
  console.log(msg);
} else {
  console.log(alerts.length ? `(unchanged) ${alerts.length} active alert(s)` : "all healthy");
}
// the failure keys are one-off events, not lasting conditions: do not carry them into the next run
fs.writeFileSync(STATE, JSON.stringify({ keys: state.keys.filter((k) => !k.startsWith("kas-leg-failures-") && !k.startsWith("base-call-failures-") && !k.startsWith("undelivered-")), lastPost: state.lastPost, failedCount, failedOutboundCount, undeliveredCount, readySince, ts: now }));

// --- Bazaar listing watch: check the CDP catalog until we're indexed, then alert once. ---
const BAZAAR_STATUS = `${HOME}/.k402/bazaar-status.json`;
let bz = { listed: false };
try { bz = JSON.parse(fs.readFileSync(BAZAAR_STATUS, "utf8")); } catch {}
if (!bz.listed) {
  try {
    const res = await fetch("https://api.agentic.market/v1/services/search?q=" + encodeURIComponent("router.kaspa-402.org"), { signal: AbortSignal.timeout(15000) });
    const j = await res.json();
    const items = j.services || j.results || j.items || [];
    const mine = items.filter((s) => JSON.stringify(s).includes("router.kaspa-402.org"));
    const listed = mine.length > 0;
    const resource = mine[0]?.name || (mine[0]?.endpoints || [{}])[0]?.url || null;
    if (listed) {
      const msg = `🎉 **kaspa-x402-router** is now LISTED on agentic.market (Coinbase's x402 marketplace) — agents can discover it${resource ? ` (${resource})` : ""}`;
      if (WEBHOOK) { try { await fetch(WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: msg }) }); } catch {} }
      try { fs.appendFileSync(`${HOME}/.k402/router-alerts.log`, `${new Date().toISOString()} ${msg}\n`); } catch {}
      console.log(msg);
    }
    fs.writeFileSync(BAZAAR_STATUS, JSON.stringify({ listed, resource, checkedTs: now }));
  } catch (e) { console.error("bazaar check failed:", String(e).slice(0, 120)); }
} else {
  console.log("bazaar: already listed");
}
