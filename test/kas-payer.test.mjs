import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createKasPayer, readPayment, refusedByPayerLimits } from "../src/kas-payer.mjs";

// A stand-in for kx402, written to a file and run as the real one is. `serveBody` is what `serve` does;
// `pay` always answers one JSON document. It appends what it was asked to `log`.
function fakeKx402({ serveBody, payResult = { status: 200, body: { result: "one-shot" }, txid: "aa" } }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-kx402-")), file = path.join(dir, "kx402.mjs"), log = path.join(dir, "log");
  fs.writeFileSync(file, `
import fs from "node:fs"; import readline from "node:readline";
const [cmd, ...rest] = process.argv.slice(2);
const note = (s) => fs.appendFileSync(${JSON.stringify(log)}, s + "\\n");
if (cmd === "pay") { note("pay " + process.pid + " " + rest[0] + " max=" + rest[rest.indexOf("--max") + 1]); console.log(JSON.stringify(${JSON.stringify(payResult)})); }
else if (cmd === "serve") { note("serve " + process.pid); ${serveBody} }
else { console.error('kx402: unknown command "' + cmd + '"'); process.exitCode = 1; }
`);
  return { kx402: file, configFile: "cfg", read: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []) };
}
const SERVE = `
console.log(JSON.stringify({ ready: true, address: "kaspa:qq", node: "ws://node.example:17110" }));
for await (const line of readline.createInterface({ input: process.stdin })) {
  const r = JSON.parse(line); note("req " + process.pid + " " + r.url + " max=" + r.max);
  if (r.url.endsWith("/die")) process.exit(3);
  if (r.url.endsWith("/fail")) { console.log(JSON.stringify({ id: r.id, ok: false, error: "node hung up" })); continue; }
  if (r.url.endsWith("/refused")) { console.log(JSON.stringify({ id: r.id, ok: true, result: { status: 402, body: { error: "invalid_transaction_state" } } })); continue; }
  console.log("a stray line that is not JSON");
  console.log(JSON.stringify({ id: r.id, ok: true, result: { status: 200, body: { result: "answer for " + r.url }, txid: "bb", offer: { amount: "121800000" }, settlement: { transaction: "cc", finality: "accepted" } } }));
}`;
const quiet = () => {};

test("a kx402 result: the answer and a receipt, or an error when the gateway did not serve", () => {
  assert.deepEqual(readPayment({ status: 200, body: { result: { a: 1 } }, txid: "bb", offer: { amount: "121800000" }, settlement: { transaction: "cc", finality: "accepted" } }), {
    result: { a: 1 },
    settlement: { network: "kaspa:mainnet", txid: "cc", amountKas: 1.218, finality: "accepted", explorer: "https://explorer.kaspa.org/txs/cc" },
  });
  assert.equal(readPayment({ status: 200, body: "plain" }).settlement, null);
  assert.throws(() => readPayment({ status: 402, body: { error: "invalid_transaction_state" } }), /kaspa gateway 402: .*invalid_transaction_state/);
});

test("payments go to one kx402 kept open, each with its own limit", async () => {
  const k = fakeKx402({ serveBody: SERVE });
  const payer = createKasPayer({ ...k, log: quiet });
  const a = await payer.pay("https://gw.example/a", 111n);
  const b = await payer.pay("https://gw.example/b", 222n);
  payer.stop();
  assert.equal(a.result, "answer for https://gw.example/a");
  assert.equal(b.settlement.txid, "cc");
  const log = k.read(), pid = log[0].split(" ")[1];
  assert.deepEqual(log, [`serve ${pid}`, `req ${pid} https://gw.example/a max=111`, `req ${pid} https://gw.example/b max=222`]);
  assert.equal(payer.mode(), "serve");
});

test("a failed or refused payment is an error and is not paid a second time", async () => {
  const k = fakeKx402({ serveBody: SERVE });
  const payer = createKasPayer({ ...k, log: quiet });
  await assert.rejects(payer.pay("https://gw.example/fail", 1n), /node hung up/);
  await assert.rejects(payer.pay("https://gw.example/refused", 1n), /kaspa gateway 402/);
  payer.stop();
  assert.equal(k.read().filter((l) => l.startsWith("req ") || l.startsWith("pay ")).length, 2);
});

test("a kx402 that ends is started again for the next payment; the payment it was holding fails", async () => {
  const k = fakeKx402({ serveBody: SERVE });
  const payer = createKasPayer({ ...k, log: quiet });
  await assert.rejects(payer.pay("https://gw.example/die", 1n), /kx402 serve ended \(exit 3\)/);
  assert.equal((await payer.pay("https://gw.example/next", 1n)).result, "answer for https://gw.example/next");
  payer.stop();
  const pids = k.read().filter((l) => l.startsWith("serve ")).map((l) => l.split(" ")[1]);
  assert.equal(pids.length, 2);
  assert.notEqual(pids[0], pids[1]);
});

test("a kx402 that has no serve command pays the old way, one process for one payment", async () => {
  const k = fakeKx402({ serveBody: `console.error('kx402: unknown command "serve"'); process.exit(1);` });
  const payer = createKasPayer({ ...k, log: quiet });
  assert.equal((await payer.pay("https://gw.example/a", 7n)).result, "one-shot");
  assert.equal((await payer.pay("https://gw.example/b", 8n)).result, "one-shot");
  assert.equal(payer.mode(), "one process per payment");
  const log = k.read();
  assert.equal(log.filter((l) => l.startsWith("serve ")).length, 1);          // asked once, not before every payment
  assert.deepEqual(log.filter((l) => l.startsWith("pay ")).map((l) => l.split(" ").slice(2).join(" ")), ["https://gw.example/a max=7", "https://gw.example/b max=8"]);
});

test("a payment that never answers ends with an error, and that kx402 is not used again", async () => {
  const k = fakeKx402({ serveBody: `console.log(JSON.stringify({ ready: true })); for await (const line of readline.createInterface({ input: process.stdin })) { note("req " + process.pid); }` });
  const payer = createKasPayer({ ...k, log: quiet, timeoutMs: 150 });
  await assert.rejects(payer.pay("https://gw.example/a", 1n), /no answer in 0\.15 s/);
  await assert.rejects(payer.pay("https://gw.example/b", 1n), /no answer/);
  payer.stop();
  assert.equal(k.read().filter((l) => l.startsWith("serve ")).length, 2);
});

test("kx402's refusals for the operator's spending limits are told from other failures", () => {
  // as kx402 words them (src/limits.mjs), passed on by `serve` as the error's message
  for (const m of [
    "over budget: this payment costs 135068734 sompi with its fee, and 135068734 of 200000000 sompi are already spent in the last 1h",
    "offer wants 141633296 sompi but KASPA_X402_MAX_PER_PAYMENT_SOMPI is 100000000",
    "refusing to pay: cannot use the spend log /x/spend-kaspa-q.jsonl (the last line is incomplete)",
  ]) assert.equal(refusedByPayerLimits(new Error(m)), true, m);
  assert.equal(refusedByPayerLimits("Error: over budget: x"), true);
  for (const m of [
    "offer wants 141633296 sompi but --max is 100000000", // the router's own maximum: the price moved, not a limit
    "kaspa gateway 500: {}", "kx402 serve: no answer in 180 s", "kx402 serve ended (exit 1)",
  ]) assert.equal(refusedByPayerLimits(new Error(m)), false, m);
  assert.equal(refusedByPayerLimits(undefined), false);
});
