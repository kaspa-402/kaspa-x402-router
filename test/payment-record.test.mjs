import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { authorizationOf, authorizationOfHeader, createPaymentRecord, recordSettlements, PRUNE_MARGIN_S } from "../src/payment-record.mjs";
import { explainRefusedPayments, SETTLEMENT_FAILED_WORDS } from "../src/refused-payment.mjs";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const PAYER = "0x00000000000000000000000000000000000000Aa";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const payload = (nonce = "0x01", validBefore = 2_000_000_000) => ({
  x402Version: 2, resource: { url: "https://router.example/call/ask" }, accepted: { scheme: "exact", network: "eip155:8453", asset: USDC },
  payload: { signature: "0xsig", authorization: { from: PAYER, to: "0xto", value: "10000", validAfter: "0", validBefore: String(validBefore), nonce } },
});
const dir = () => mkdtempSync(join(tmpdir(), "payrec-"));

test("an authorization is keyed by network, asset, payer and nonce, and the key holds no address", () => {
  const a = authorizationOf(payload("0xAB"));
  assert.match(a.key, /^[0-9a-f]{64}$/);
  assert.equal(a.key, authorizationOf({ ...payload("0xab"), payload: { authorization: { ...payload().payload.authorization, from: PAYER.toLowerCase(), nonce: "0xab" } } }).key);
  assert.notEqual(a.key, authorizationOf(payload("0xac")).key);
  assert.notEqual(a.key, authorizationOf({ ...payload("0xab"), accepted: { network: "eip155:137", asset: USDC } }).key);
  assert.equal(authorizationOfHeader({ "payment-signature": b64(payload("0xab")) }).key, a.key);
  assert.equal(authorizationOf({ accepted: { network: "eip155:8453" }, payload: {} }), null);
  assert.equal(authorizationOfHeader({ "payment-signature": "not json" }), null);
});

test("the record survives a restart, holds no address, and is pruned after expiry plus the margin", () => {
  const d = dir(); const file = join(d, "rec.json");
  let t = 1_000_000;
  const now = () => t;
  const r = createPaymentRecord({ file, now });
  const a = authorizationOf(payload("0x01", t + 600));
  const b = authorizationOf(payload("0x02", t + 600));
  r.settling(a); r.settled(a); r.settling(b);
  const text = readFileSync(file, "utf8");
  assert.ok(!text.toLowerCase().includes(PAYER.slice(2).toLowerCase()), "no payer in the record");
  assert.ok(!text.includes("0x01\""), "no nonce in the record");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const again = createPaymentRecord({ file, now });
  assert.equal(again.stateOf(a.key), "settled");
  assert.equal(again.stateOf(b.key), "settling", "a settlement cut by a restart stays unknown");
  t += 600 + PRUNE_MARGIN_S + 1;
  assert.equal(again.prune(), 2);
  assert.equal(createPaymentRecord({ file, now }).size(), 0);
});

test("a claim is in memory only, one request at a time, and ends with its request", () => {
  const r = createPaymentRecord();
  const a = authorizationOf(payload());
  const token = r.claim(a);
  assert.ok(token);
  assert.equal(r.claim(a), null);
  assert.equal(r.stateOf(a.key), "in_handler");
  r.release(a, 999); // another request's release does not end it
  assert.equal(r.stateOf(a.key), "in_handler");
  r.release(a, token);
  assert.equal(r.stateOf(a.key), null);
});

test("a failed settlement goes on the private list, with payer and nonce, mode 0600", () => {
  const d = dir(); const failedList = join(d, "failed.jsonl");
  const r = createPaymentRecord({ file: join(d, "rec.json"), failedList, now: () => 5 });
  r.failed(authorizationOf(payload("0x09")), { reason: "boom" });
  const line = JSON.parse(readFileSync(failedList, "utf8").trim());
  assert.deepEqual(line, { state: "failed", ts: 5, network: "eip155:8453", asset: USDC.toLowerCase(), payer: PAYER.toLowerCase(), nonce: "0x09", validBefore: 2_000_000_000, resource: "https://router.example/call/ask", reason: "boom" });
  assert.equal(statSync(failedList).mode & 0o777, 0o600);
  assert.equal(r.stateOf(authorizationOf(payload("0x09")).key), "failed");
});

test("a settlement goes on the private list when it starts and leaves it when it confirms", () => {
  const d = dir(); const failedList = join(d, "failed.jsonl");
  const r = createPaymentRecord({ file: join(d, "rec.json"), failedList, now: () => 7 });
  const a = authorizationOf(payload("0x0a")); const b = authorizationOf(payload("0x0b"));
  r.settling(a);
  assert.deepEqual(r.privateList().map((l) => [l.state, l.nonce, l.payer]), [["settling", "0x0a", PAYER.toLowerCase()]]);
  assert.equal(statSync(failedList).mode & 0o777, 0o600);
  r.settling(b);
  r.settled(a);
  assert.deepEqual(r.privateList().map((l) => [l.state, l.nonce]), [["settling", "0x0b"]], "a confirmed settlement leaves nothing to check");
  r.failed(b, { reason: "boom" });
  assert.deepEqual(r.privateList().map((l) => [l.state, l.nonce, l.reason]), [["failed", "0x0b", "boom"]], "its settling line became one failed line");
});

test("a crash between the settlement's start and its outcome leaves it on the private list, also after a restart", () => {
  const d = dir(); const file = join(d, "rec.json"); const failedList = join(d, "failed.jsonl");
  const r = createPaymentRecord({ file, failedList, now: () => 9 });
  const a = authorizationOf(payload("0x0c"));
  r.settling(a);
  // the process dies here: no settled() or failed() ever runs
  const again = createPaymentRecord({ file, failedList, now: () => 99 });
  assert.equal(again.stateOf(a.key), "settling");
  const lines = again.privateList();
  assert.equal(lines.length, 1);
  assert.deepEqual({ state: lines[0].state, ts: lines[0].ts, nonce: lines[0].nonce, payer: lines[0].payer, validBefore: lines[0].validBefore, resource: lines[0].resource },
    { state: "settling", ts: 9, nonce: "0x0c", payer: PAYER.toLowerCase(), validBefore: 2_000_000_000, resource: "https://router.example/call/ask" });
  // the same authorization settling again after the restart does not leave a stale line behind once it confirms
  again.settling(a); again.settled(a);
  assert.deepEqual(again.privateList(), []);
});

test("a crash mid-append: after a restart and a failed settlement, every earlier entry and the half line are still there", () => {
  const d = dir(); const file = join(d, "rec.json"); const failedList = join(d, "failed.jsonl");
  const r = createPaymentRecord({ file, failedList, now: () => 11 });
  const a = authorizationOf(payload("0x21")); const b = authorizationOf(payload("0x22")); const c = authorizationOf(payload("0x23"));
  r.failed(a, { reason: "earlier" });
  r.settling(b);
  // the process dies part-way through appending the next line
  const half = '{"state":"settling","ts":11,"network":"eip155:8453","pay';
  appendFileSync(failedList, half);
  const again = createPaymentRecord({ file, failedList, now: () => 12 });
  assert.deepEqual(again.privateList().map((l) => [l.state, l.nonce]), [["failed", "0x21"], ["settling", "0x22"]], "the half line hides nothing");
  again.settling(c);
  assert.ok(readFileSync(failedList, "utf8").includes(half + "\n{"), "the new line starts on a line of its own");
  again.failed(c, { reason: "boom" });
  const text = readFileSync(failedList, "utf8");
  assert.ok(text.split("\n").includes(half), "the half line is kept as it was");
  assert.deepEqual(again.privateList().map((l) => [l.state, l.nonce]), [["failed", "0x21"], ["settling", "0x22"], ["failed", "0x23"]]);
});

test("a bad line in the middle survives a settle-confirm rewrite and a prune", () => {
  const d = dir(); const failedList = join(d, "failed.jsonl");
  let t = 1_000_000;
  const r = createPaymentRecord({ file: join(d, "rec.json"), failedList, now: () => t });
  const a = authorizationOf(payload("0x31", t + 300)); const b = authorizationOf(payload("0x32", t + 300));
  r.settling(a);
  appendFileSync(failedList, "not json at all\n");
  r.settling(b);
  r.settled(a);
  assert.equal(readFileSync(failedList, "utf8"), "not json at all\n" + JSON.stringify(r.privateList()[0]) + "\n");
  t += 300 + PRUNE_MARGIN_S + 1;
  r.prune();
  assert.equal(readFileSync(failedList, "utf8"), "not json at all\n", "a line that cannot be read is never pruned away");
});

test("only a missing private list reads as empty; any other read error is thrown", () => {
  const d = dir();
  assert.deepEqual(createPaymentRecord({ failedList: join(d, "none.jsonl") }).privateList(), []);
  const asDir = join(d, "is-a-dir.jsonl"); mkdirSync(asDir);
  assert.throws(() => createPaymentRecord({ failedList: asDir }).privateList(), /EISDIR/);
});

test("the private list drops entries a day after their authorization expires", () => {
  const d = dir(); const failedList = join(d, "failed.jsonl");
  let t = 1_000_000;
  const r = createPaymentRecord({ file: join(d, "rec.json"), failedList, now: () => t });
  r.failed(authorizationOf(payload("0x0d", t + 300)), { reason: "x" });
  r.settling(authorizationOf(payload("0x0e", t + 300 + PRUNE_MARGIN_S + 100)));
  t += 300 + PRUNE_MARGIN_S + 1;
  r.prune();
  assert.deepEqual(r.privateList().map((l) => l.nonce), ["0x0e"]);
});

// A stand-in for the x402 resource server and its express middleware: verification by a facilitator that refuses an
// authorization already used on chain, the paid handler, then the settlement with the server's hooks around it.
function fakeX402({ chainUsed, settleMs = 0, settleFails = false }) {
  const hooks = { before: [], after: [], failure: [] };
  const server = { onBeforeSettle: (h) => hooks.before.push(h), onAfterSettle: (h) => hooks.after.push(h), onSettleFailure: (h) => hooks.failure.push(h) };
  const gate = (handlerMs) => async (req, res) => {
    const p = JSON.parse(Buffer.from(req.get("payment-signature"), "base64").toString());
    const n = p.payload.authorization.nonce;
    if (chainUsed.has(n)) {
      res.set("payment-required", b64({ x402Version: 2, error: "invalid_exact_evm_payload_authorization_nonce", accepts: [] }));
      return res.status(402).json({});
    }
    await new Promise((ok) => setTimeout(ok, handlerMs));
    res.locals.answered = true; // as the paid handler marks it (server.mjs)
    for (const h of hooks.before) await h({ paymentPayload: p });
    await new Promise((ok) => setTimeout(ok, settleMs));
    if (settleFails) {
      for (const h of hooks.failure) await h({ paymentPayload: p, error: new Error("facilitator settle failed") });
      return res.status(402).json({});
    }
    chainUsed.add(n);
    for (const h of hooks.after) await h({ paymentPayload: p, result: { success: true, transaction: "0xtx" } });
    res.json({ ok: true });
  };
  return { server, gate };
}

async function serve(record, x402, handlerMs) {
  const app = express();
  recordSettlements(x402.server, record, { log: () => {} });
  app.use(explainRefusedPayments({ record, log: () => {} }));
  app.get("/call/ask", x402.gate(handlerMs));
  const srv = await new Promise((ok) => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
  const url = `http://127.0.0.1:${srv.address().port}/call/ask`;
  const call = (p) => fetch(url, { headers: { "payment-signature": b64(p) } }).then(async (r) => ({ status: r.status, body: await r.json() }));
  return { call, close: () => new Promise((ok) => srv.close(ok)) };
}

test("29 December: the same payment sent twice, one second apart — the first is charged, the second is told so", async () => {
  const d = dir(); const file = join(d, "rec.json");
  const chainUsed = new Set();
  const record = createPaymentRecord({ file });
  const s = await serve(record, fakeX402({ chainUsed }), 200);
  const p = payload("0x29");
  const first = await s.call(p);
  await new Promise((ok) => setTimeout(ok, 1000));
  const second = await s.call(p);
  await s.close();
  assert.equal(first.status, 200);
  assert.equal(second.status, 409);
  assert.equal(second.body.code, "payment_already_used");
  assert.equal(second.body.charged, true);
  assert.equal(second.body.retryable, false);
  assert.match(second.body.error, /the earlier request with this payment was charged/);

  // after a restart the record still answers, without asking the facilitator
  const restarted = createPaymentRecord({ file });
  const s2 = await serve(restarted, fakeX402({ chainUsed: new Set() }), 0);
  const third = await s2.call(p);
  await s2.close();
  assert.equal(third.status, 409);
  assert.equal(third.body.code, "payment_already_used");
  assert.equal(third.body.charged, true);
});

test("the same payment again while the first request is still in progress: charged unknown, and the service is not paid twice", async () => {
  const chainUsed = new Set();
  const record = createPaymentRecord();
  let handled = 0;
  const x402 = fakeX402({ chainUsed });
  const gate = x402.gate(1500);
  x402.gate = (ms) => async (req, res) => { handled++; return gate(req, res); };
  const s = await serve(record, x402, 1500);
  const p = payload("0x30");
  const firstP = s.call(p);
  await new Promise((ok) => setTimeout(ok, 1000));
  const second = await s.call(p);
  const first = await firstP;
  await s.close();
  assert.equal(first.status, 200);
  assert.equal(second.status, 409);
  assert.equal(second.body.code, "payment_already_used");
  assert.equal(second.body.charged, "unknown");
  assert.match(second.body.error, /still being completed/);
  assert.equal(handled, 1, "the second request never reached the paid handler");
  assert.equal(record.stateOf(authorizationOf(p).key), "settled");
});

test("a refused payment the router never took speaks for this request only; a released claim lets it be tried again", async () => {
  const chainUsed = new Set(["0x31"]); // used elsewhere, not through this router
  const record = createPaymentRecord();
  const s = await serve(record, fakeX402({ chainUsed }), 0);
  const r1 = await s.call(payload("0x31"));
  const r2 = await s.call(payload("0x31"));
  await s.close();
  for (const r of [r1, r2]) {
    assert.equal(r.status, 402);
    assert.equal(r.body.code, "payment_refused");
    assert.equal(r.body.charged, false);
    assert.match(r.body.error, /speaks for this request only/);
  }
  assert.equal(record.stateOf(authorizationOf(payload("0x31")).key), null);
});

test("a settlement that fails: the wording, the private list, and the same payment again is charged unknown", async () => {
  const d = dir(); const failedList = join(d, "failed.jsonl");
  const record = createPaymentRecord({ file: join(d, "rec.json"), failedList });
  const s = await serve(record, fakeX402({ chainUsed: new Set(), settleFails: true }), 0);
  const p = payload("0x32");
  const first = await s.call(p);
  const second = await s.call(p);
  await s.close();
  assert.equal(first.status, 402);
  assert.equal(first.body.code, "settlement_failed");
  assert.equal(first.body.charged, "unknown");
  assert.equal(first.body.error, SETTLEMENT_FAILED_WORDS);
  assert.doesNotMatch(JSON.stringify(first.body), /refund/i);
  assert.equal(second.status, 409);
  assert.equal(second.body.charged, "unknown");
  assert.ok(existsSync(failedList));
  assert.equal(JSON.parse(readFileSync(failedList, "utf8").trim()).nonce, "0x32");
});

test("the normal path through the server leaves nothing on the private list", async () => {
  const d = dir(); const failedList = join(d, "failed.jsonl");
  const record = createPaymentRecord({ file: join(d, "rec.json"), failedList });
  const s = await serve(record, fakeX402({ chainUsed: new Set() }), 0);
  const r = await s.call(payload("0x33"));
  await s.close();
  assert.equal(r.status, 200);
  assert.deepEqual(record.privateList(), []);
});

test("a settlement still in progress is on the private list as settling until it confirms", async () => {
  const d = dir(); const failedList = join(d, "failed.jsonl");
  const record = createPaymentRecord({ file: join(d, "rec.json"), failedList });
  const s = await serve(record, fakeX402({ chainUsed: new Set(), settleMs: 400 }), 0);
  const firstP = s.call(payload("0x34"));
  await new Promise((ok) => setTimeout(ok, 200));
  assert.deepEqual(record.privateList().map((l) => [l.state, l.nonce]), [["settling", "0x34"]], "a crash now would leave it for the on-chain check");
  const first = await firstP;
  await s.close();
  assert.equal(first.status, 200);
  assert.deepEqual(record.privateList(), []);
});

test("a paid request with no payment the record can key (a Solana-shaped payload) is refused before the handler", async () => {
  const record = createPaymentRecord({});
  let reached = 0;
  const app = express();
  app.use(explainRefusedPayments({ record, log: () => {} }));
  app.get("/call/ask", (req, res) => { reached += 1; res.json({ ok: true }); });
  const srv = await new Promise((ok) => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
  const url = `http://127.0.0.1:${srv.address().port}/call/ask`;
  // the shape of an x402 exact payment on Solana: a signed transaction, no EVM authorization, no nonce
  const solana = {
    x402Version: 2, resource: { url: "https://router.example/call/ask" },
    accepted: { scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: "10000", payTo: "So1anaPayTo111111111111111111111111111111111" },
    payload: { transaction: Buffer.from("a signed solana transaction").toString("base64") },
  };
  const r = await fetch(url, { headers: { "payment-signature": b64(solana) } });
  const body = await r.json();
  // and an EVM-shaped one with its nonce missing
  const noNonce = payload("0x01"); delete noNonce.payload.authorization.nonce;
  const r2 = await fetch(url, { headers: { "payment-signature": b64(noNonce) } });
  await new Promise((ok) => srv.close(ok));
  assert.equal(r.status, 400);
  assert.equal(body.code, "payment_unrecognized");
  assert.equal(body.charged, false);
  assert.equal(body.retryable, false);
  assert.equal(r2.status, 400);
  assert.equal(reached, 0);
  assert.equal(record.size(), 0);
});
