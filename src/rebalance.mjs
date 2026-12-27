// KAS auto-rebalancer for the router's closed loop. The router pays the Kaspa gateway from the
// PAYER wallet; that KAS lands in the PAYEE wallet (both the operator's). Over time the payer
// breaks into small change coins and the payee accumulates. This sweeps the payer's coins (and the
// payee's, when the payer alone is short) into ONE payer UTXO so the payer can always cover the
// priciest service — no manual funding. Internal transfers only (payer+payee -> payer); it never
// sends KAS outside the operator's wallets.
//   node src/rebalance.mjs          do it
//   node src/rebalance.mjs --dry    build the transactions and print them; submit nothing
import fs from "node:fs";
import { createRequire } from "node:module";
import { planRebalance } from "./rebalance-plan.mjs";
import { acquireWalletLock } from "./payer-lock.mjs";

const DRY = process.argv.includes("--dry");
const KX402_DIR = process.env.KX402_DIR || process.env.HOME + "/kx402";
const WASM = KX402_DIR + "/vendor/kaspa-wasm32-sdk/nodejs/kaspa/kaspa.js";
const req = createRequire(WASM);
globalThis.WebSocket = req(KX402_DIR + "/node_modules/websocket").w3cwebsocket;
const k = req(WASM);
k.initConsolePanicHook?.();

const MIN_UTXO = BigInt(Math.round(Number(process.env.MIN_UTXO_KAS || "8") * 1e8)); // payer's largest must clear this
const MAX_PAYER_COINS = Number(process.env.MAX_PAYER_COINS || "20"); // sweep when the payer holds more coins than this
const DEADLINE_MS = Number(process.env.REBALANCE_DEADLINE_SEC || "120") * 1000;
const ts = () => new Date().toISOString();
const kas = (s) => (Number(s) / 1e8).toFixed(3);

// A run that cannot finish must end: a hung run blocks every later one.
const deadline = setTimeout(() => { console.error(ts(), `ERR no result after ${DEADLINE_MS / 1000}s — giving up`); process.exit(3); }, DEADLINE_MS);

const payerKey = fs.readFileSync(process.env.HOME + "/.config/kaspa-402-mainnet-payer.key", "utf8").trim();
const payeeKey = (fs.readFileSync(process.env.HOME + "/.config/k402-mainnet-settlement.env", "utf8")
  .match(/CHANNEL_PAYEE_KEY=([0-9a-fA-F]+)/) || [])[1];
if (!payeeKey) { console.error(ts(), "ERR no payee key"); process.exit(1); }

const payerPriv = new k.PrivateKey(payerKey);
const payeePriv = new k.PrivateKey(payeeKey);
const payerAddr = payerPriv.toAddress("mainnet").toString();
const payeeAddr = payeePriv.toAddress("mainnet").toString();
const amtOf = (e) => BigInt(e.amount ?? e.entry?.amount ?? 0);

const STATUS_FILE = process.env.HOME + "/.k402/rebalance-status.json";
const st = { ts: Math.floor(Date.now() / 1000), action: "error", error: null, minKas: Number(MIN_UTXO) / 1e8, payerLargestKas: null, payerTotalKas: null, payerUtxos: null, txid: null };

let rpc, lock;
try {
  // Take the first node that connects and answers. A node can accept the socket and then never
  // answer, and the SDK's own connect timeout does not always fire, so each attempt is raced
  // against a hard timeout.
  let last = "no resolver gave a node";
  for (const s of ["maxim.kaspa.stream", "eric.kaspa.stream", "sean.kaspa.stream", "troy.kaspa.stream", "jake.kaspa.green", "noah.kaspa.blue"]) {
    let url;
    try { const r = await fetch(`https://${s}/v2/kaspa/mainnet/tls/wrpc/borsh`, { signal: AbortSignal.timeout(8000) }); if (r.ok) url = (await r.json()).url; } catch {}
    if (!url) continue;
    const c = new k.RpcClient({ url, encoding: k.Encoding.Borsh, networkId: "mainnet" });
    let timer;
    try {
      await Promise.race([
        (async () => { await c.connect({ timeoutDuration: 6000, retries: 0 }); const i = await c.getServerInfo(); if (!i.isSynced || !i.hasUtxoIndex) throw new Error("node unsynced or without UTXO index"); })(),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("node did not answer within 8s")), 8000); }),
      ]);
      rpc = c;
      break;
    } catch (e) { last = String(e?.message ?? e); c.disconnect().catch(() => {}); } finally { clearTimeout(timer); }
  }
  if (!rpc) throw new Error(`no usable node (${last})`);

  // One spender of the payer's coins at a time (payer-lock.mjs): a payment in flight has spent the coin this run
  // would read, and a sweep in flight has spent the coin a payment would pick. A busy payer is not an error: the
  // next run looks again.
  if (!DRY) {
    try { lock = await acquireWalletLock(payerAddr, { who: "the rebalancer", waitMs: 45_000 }); }
    catch (e) { st.action = "busy"; console.log(ts(), `payer busy — nothing done this run (${String(e.message)})`); }
  }
  if (!DRY && !lock) throw Object.assign(new Error("busy"), { busy: true });
  const { entries: payerUtxos } = await rpc.getUtxosByAddresses([payerAddr]);
  const { entries: payeeUtxos } = await rpc.getUtxosByAddresses([payeeAddr]);
  const payerLargest = payerUtxos.reduce((m, e) => (amtOf(e) > m ? amtOf(e) : m), 0n);
  const payerTotal = payerUtxos.reduce((s, e) => s + amtOf(e), 0n);
  st.payerLargestKas = Number(payerLargest) / 1e8;
  st.payerTotalKas = Number(payerTotal) / 1e8;
  st.payerUtxos = payerUtxos.length;
  console.log(ts(), `payer largest ${kas(payerLargest)} / total ${kas(payerTotal)} (${payerUtxos.length} utxos) | payee ${payeeUtxos.length} utxos | min ${kas(MIN_UTXO)}`);

  const DUST = 100_000n;
  const plan = planRebalance({ payer: payerUtxos.map(amtOf), payee: payeeUtxos.map(amtOf), minUtxo: MIN_UTXO, maxPayerCoins: MAX_PAYER_COINS, dust: DUST });
  if (plan.action === "healthy") {
    st.action = "healthy";
    console.log(ts(), "healthy — no action");
  } else if (plan.action === "starved") {
    st.action = "starved";
    console.error(ts(), `STARVED: loop total ${kas(plan.total)} < min ${kas(MIN_UTXO)} — add KAS (or convert some earned USDC).`);
    process.exitCode = 2;
  } else {
    // Sweep every chosen coin into one payer coin: no payment output, so everything but the fee
    // comes back as a single "change" coin and nothing small is left behind. The generator splits
    // the inputs over as many transactions as their mass needs and merges the results.
    const entries = [...payerUtxos, ...(plan.usePayee ? payeeUtxos : [])].filter((e) => amtOf(e) >= DUST);
    console.log(ts(), `REBALANCE (${plan.reason}): sweeping ${entries.length} utxos${plan.usePayee ? " (payer + payee)" : " (payer only)"}, ${kas(plan.total)} KAS -> one payer UTXO${DRY ? " [DRY RUN]" : ""}`);
    const { transactions, summary } = await k.createTransactions({ entries, changeAddress: payerAddr, networkId: "mainnet" });
    for (const tx of transactions) {
      const t = tx.transaction;
      console.log(ts(), `  tx ${tx.id}: ${t.inputs.length} in -> ${t.outputs.map((o) => kas(o.value)).join(" + ")} KAS, fee ${tx.feeAmount} sompi, mass ${tx.mass}`);
    }
    console.log(ts(), `  ${transactions.length} tx(s), fees ${summary.fees} sompi, final coin ${kas(transactions.at(-1).transaction.outputs[0].value)} KAS`);
    if (DRY) {
      console.log(ts(), "dry run — nothing signed or submitted");
    } else {
      let txid;
      for (const tx of transactions) { tx.sign([payerPriv, payeePriv]); txid = String(await tx.submit(rpc)); console.log(ts(), `  submitted ${txid}`); }
      // The lock is kept until the node shows the new coin: before that a payment would pick a coin this sweep spent.
      for (let i = 0; i < 60; i++) {
        const { entries } = await rpc.getUtxosByAddresses([payerAddr]);
        if (entries.some((e) => String(e.outpoint?.transactionId ?? e.entry?.outpoint?.transactionId) === txid)) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      st.action = "rebalanced";
      st.txid = txid;
      console.log(ts(), `done — ${transactions.length} tx(s), final ${txid}`);
    }
  }
} catch (e) {
  if (!e?.busy) {
    st.error = String(e?.message ?? e).slice(0, 300);
    console.error(ts(), "ERR", st.error);
    process.exitCode = 1;
  }
} finally {
  lock?.release();
  clearTimeout(deadline);
  await rpc?.disconnect().catch(() => {});
  if (!DRY) {
    try {
      fs.mkdirSync(STATUS_FILE.replace(/\/[^/]+$/, ""), { recursive: true });
      fs.writeFileSync(STATUS_FILE, JSON.stringify(st));
    } catch { /* status file is best-effort */ }
  }
}
