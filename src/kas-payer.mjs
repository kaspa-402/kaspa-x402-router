// The router's Kaspa payer. It keeps ONE kx402 process open (`kx402 serve`: one wallet, one node connection) and
// hands it each payment, instead of starting kx402 for every call: loading the SDK, finding a node and connecting
// took longer than the payment (2026-12-27: 8 s in three calls of four, 42 s in one, against 0.3 s to pay).
//
// The process is started on the first payment and again whenever it has ended. A kx402 without `serve`, or one
// that does not come up, is not an outage: that payment is made the old way, one process for one payment.
import { spawn } from "node:child_process";
import readline from "node:readline";

// What a kx402 result means for the router: { result, settlement }, or an error when the gateway did not serve.
// `settlement` is a verifiable receipt of the KAS leg (txid + amount + finality).
export function readPayment(r, log) {
  // where the payment's time went (ms per step), when kx402 says: numbers only, for the journal
  if (log && r?.timings && typeof r.timings === "object") log(`kaspa payer: steps ${Object.entries(r.timings).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => `${k} ${v}`).join(", ")} ms`);
  if (!(r?.status >= 200 && r.status < 300)) throw new Error(`kaspa gateway ${r?.status}: ${JSON.stringify(r?.body).slice(0, 200)}`);
  // settlement txid from the gateway's PAYMENT-RESPONSE header if present, else the payer's broadcast txid
  const txid = r.settlement?.transaction || r.txid || null;
  const settlement = txid
    ? {
        network: "kaspa:mainnet",
        txid,
        amountKas: r.offer?.amount ? Number(r.offer.amount) / 1e8 : null,
        finality: r.settlement?.finality || "accepted",
        explorer: `https://explorer.kaspa.org/txs/${txid}`,
      }
    : null;
  return { result: r.body?.result ?? r.body, settlement };
}

// Whether kx402 refused the payment for the operator's spending limits (KASPA_X402_MAX_PER_PAYMENT_SOMPI,
// KASPA_X402_BUDGET_SOMPI, or a spend log it cannot use). kx402 decides this before it signs, so nothing was paid.
export function refusedByPayerLimits(e) {
  const m = String(e?.message ?? e);
  return /\bover budget: /.test(m) || /\bbut KASPA_X402_MAX_PER_PAYMENT_SOMPI is \d+/.test(m) || /\brefusing to pay: /.test(m);
}

// One payment by a kx402 started for it (`kx402 pay --json`). kx402 refuses an offer above `maxSompi` before it
// builds a transaction.
export function payOnce({ node = process.execPath, kx402, configFile, spawnImpl = spawn, timeoutMs = 180_000 }, url, maxSompi) {
  return new Promise((resolve, reject) => {
    const p = spawnImpl(node, [kx402, "pay", url, "--json", "--config-file", configFile, "--max", String(maxSompi)], { timeout: timeoutMs });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      let r;
      try { r = JSON.parse(out); } catch { return reject(new Error((err || out).slice(-300) || `kx402 exited ${code}: no JSON`)); }
      try { resolve(readPayment(r)); } catch (e) { reject(e); }
    });
    p.on("error", reject);
  });
}

// opts: { kx402, configFile, node, spawnImpl, timeoutMs, readyMs, log }
// → { pay(url, maxSompi) → { result, settlement }, mode() → "serve" | "one process per payment" | "not started", stop() }
export function createKasPayer(opts) {
  const { node = process.execPath, kx402, configFile, spawnImpl = spawn, timeoutMs = 180_000, readyMs = 60_000, log = console.error } = opts;
  let child = null;      // { proc, ready: Promise, waiting: Map(id → {resolve, reject}) }
  let serveUnsupported = false, lastMode = "not started", seq = 0;

  function start() {
    const proc = spawnImpl(node, [kx402, "serve", "--config-file", configFile], { stdio: ["pipe", "pipe", "pipe"] });
    const me = { proc, waiting: new Map(), ended: false };
    let err = "", isReady, notReady;
    me.ready = new Promise((resolve, reject) => { isReady = resolve; notReady = reject; });
    me.ready.catch(() => {});
    const timer = setTimeout(() => { notReady(new Error(`kx402 serve was not ready in ${readyMs / 1000} s`)); proc.kill(); }, readyMs);
    timer.unref?.();
    proc.stderr.on("data", (d) => { err = (err + d).slice(-600); });
    readline.createInterface({ input: proc.stdout }).on("line", (line) => {
      let m;
      try { m = JSON.parse(line); } catch { return; } // anything that is not a JSON line is not for us
      if (m.ready) { clearTimeout(timer); log(`kaspa payer: kx402 serve is up (node ${m.node ?? "?"})`); return isReady(); }
      const w = me.waiting.get(m.id);
      if (!w) return;
      me.waiting.delete(m.id);
      m.ok ? w.resolve(m.result) : w.reject(new Error(m.error || "kx402 serve: payment failed"));
    });
    const end = (why) => {
      if (me.ended) return;
      me.ended = true;
      clearTimeout(timer);
      if (child === me) child = null;
      if (/unknown command "serve"/.test(err)) serveUnsupported = true;
      const e = new Error(`kx402 serve ended (${why})${err ? `: ${err.trim().slice(-200)}` : ""}`);
      notReady(e);
      for (const w of me.waiting.values()) w.reject(e);
      me.waiting.clear();
    };
    proc.on("exit", (code, signal) => end(signal || `exit ${code}`));
    proc.on("error", (e) => end(String(e.message)));
    return me;
  }

  async function viaServe(url, maxSompi) {
    const me = (child ??= start());
    await me.ready;
    const id = `p${++seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {   // a payment that never answers: this process is not to be trusted with the next one
        me.waiting.delete(id);
        reject(new Error(`kx402 serve: no answer in ${timeoutMs / 1000} s`));
        if (child === me) child = null;
        me.proc.kill();
      }, timeoutMs);
      timer.unref?.();
      me.waiting.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      me.proc.stdin.write(JSON.stringify({ id, url, max: String(maxSompi) }) + "\n");
    });
  }

  return {
    async pay(url, maxSompi) {
      if (!serveUnsupported) {
        let r, started = true;
        try { const me = (child ??= start()); await me.ready; } catch (e) { started = false; log(`kaspa payer: ${String(e.message).slice(0, 200)} — paying with a process of its own`); }
        if (started) {
          lastMode = "serve";
          r = await viaServe(url, maxSompi);   // an error here is this payment's error: it is NOT paid a second time
          return readPayment(r, log);
        }
      }
      lastMode = "one process per payment";
      return payOnce({ node, kx402, configFile, spawnImpl, timeoutMs }, url, maxSompi);
    },
    mode: () => lastMode,
    stop() { child?.proc.kill(); child = null; },
  };
}
