import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { watchDelivery, settlementOf, unsentOutcome, logUndelivered, CLIENT_GONE, GONE_NOT_CHARGED, UNSENT_AFTER_SETTLEMENT, CLIENT_DISCONNECTED } from "../src/delivery.mjs";
import { requestLogger } from "../src/request-log.mjs";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const TX = "0x" + "ab".repeat(32);
const settledHeader = b64({ success: true, transaction: TX, network: "eip155:8453", payer: "0x" + "cd".repeat(20) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// a response as watchDelivery needs it: events, end, writableFinished
function fakeRes() {
  const res = new EventEmitter();
  res.writableFinished = false;
  res.end = () => res;
  return res;
}

test("an answer that was sent is reported once, as sent", () => {
  const res = fakeRes(), seen = [];
  const d = watchDelivery(res, (o) => seen.push(o));
  res.end(); res.writableFinished = true; res.emit("finish"); res.emit("close");
  assert.deepEqual(seen, [{ sent: true }]);
  assert.equal(d.gone(), false);
});

test("the connection closes while the answer is being prepared: gone, and reported when the answer is ready", () => {
  const res = fakeRes(), seen = [];
  const d = watchDelivery(res, (o) => seen.push(o));
  res.emit("close");
  assert.equal(d.gone(), true);
  assert.deepEqual(seen, []);            // the handler has not answered yet: its status is not known
  res.end();
  assert.deepEqual(seen, [{ sent: false }]);
});

test("the connection closes after the answer was handed over and before it went out: not sent", () => {
  const res = fakeRes(), seen = [];
  watchDelivery(res, (o) => seen.push(o));
  res.end(); res.emit("close");
  assert.deepEqual(seen, [{ sent: false }]);
  res.emit("finish");                    // never twice
  assert.equal(seen.length, 1);
});

test("the settlement a response carries: only a successful one, and never the payer", () => {
  assert.deepEqual(settlementOf((n) => (n === "payment-response" ? settledHeader : undefined)), { transaction: TX, network: "eip155:8453" });
  assert.equal(settlementOf(() => undefined), null);
  assert.equal(settlementOf(() => b64({ success: false, transaction: TX })), null);
  assert.equal(settlementOf(() => b64({ success: true, transaction: "see https://example.org" })), null);
  assert.equal(settlementOf(() => "not base64 json"), null);
});

test("why an answer was not sent", () => {
  const settled = (n) => (n === "payment-response" ? settledHeader : undefined), none = () => undefined;
  assert.deepEqual(unsentOutcome({ paid: true, status: 200, getHeader: settled }), { undelivered: UNSENT_AFTER_SETTLEMENT, settlement: { transaction: TX, network: "eip155:8453" } });
  assert.deepEqual(unsentOutcome({ paid: true, status: CLIENT_GONE, noted: GONE_NOT_CHARGED, getHeader: none }), { undelivered: GONE_NOT_CHARGED });
  assert.deepEqual(unsentOutcome({ paid: false, status: 402, getHeader: none }), { undelivered: CLIENT_DISCONNECTED });
  // an error answer is never a charge, whatever header it carries
  assert.deepEqual(unsentOutcome({ paid: true, status: 500, getHeader: settled }), { undelivered: CLIENT_DISCONNECTED });
});

test("the undelivered list holds the time, the service and the settlement, and nothing else", () => {
  const file = join(mkdtempSync(join(tmpdir(), "undelivered-")), "list.jsonl");
  logUndelivered({ route: "call:ask", settlement: { transaction: TX, network: "eip155:8453" }, now: 1_800_000_000_000, file });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { ts: 1_800_000_000, service: "ask", transaction: TX, network: "eip155:8453" });
});

// A router in small: the request log first, then a stand-in for the payment middleware that holds the answer back
// until "settlement" is over (as @x402/express does: >=400 cancels, otherwise it settles and adds the header),
// then a handler that takes `workMs` and answers as server.mjs handleCall does.
async function miniRouter({ workMs, settleMs }) {
  const dir = mkdtempSync(join(tmpdir(), "delivery-")), file = join(dir, "requests.jsonl"), unsent = [], settled = [];
  const app = express();
  app.use(requestLogger({ file, services: { ask: {} }, own: new Set(), onUnsentSettled: (u) => unsent.push(u) }));
  app.use((req, res, next) => {
    const end = res.end.bind(res);
    res.end = (...args) => {
      res.end = end;
      if (res.statusCode >= 400) return end(...args);
      setTimeout(() => { settled.push(req.path); res.setHeader("payment-response", settledHeader); end(...args); }, settleMs);
      return res;
    };
    next();
  });
  app.get("/call/ask", async (req, res) => {
    await sleep(workMs);
    if (res.locals.clientGone()) { res.locals.undelivered = GONE_NOT_CHARGED; return res.status(CLIENT_GONE).json({ ok: false }); }
    res.json({ ok: true });
  });
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const lines = () => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  // a paid request that the caller abandons after `hangUpMs` (0: stays for the answer)
  const call = (hangUpMs) => new Promise((resolve) => {
    const req = http.get({ port: server.address().port, host: "127.0.0.1", path: "/call/ask?q=private",
      headers: { "payment-signature": b64({ accepted: { network: "eip155:8453" }, payload: { authorization: { from: "0x" + "cd".repeat(20) } } }) } },
      (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
    req.on("error", () => resolve(null));
    if (hangUpMs) setTimeout(() => req.destroy(), hangUpMs);
  });
  return { call, lines, unsent, settled, close: () => new Promise((r) => server.close(r)) };
}

test("a buyer who stays is settled and logged as before", async () => {
  const r = await miniRouter({ workMs: 30, settleMs: 30 });
  assert.equal(await r.call(0), 200);
  await sleep(50);
  const [line] = r.lines();
  assert.deepEqual({ ...line, ts: 0, ms: 0 }, { ts: 0, route: "call:ask", status: 200, paid: true, network: "eip155:8453", ms: 0 });
  assert.deepEqual([r.settled.length, r.unsent.length], [1, 0]);
  await r.close();
});

test("a buyer who has gone before the answer is ready is not settled, and the log says so", async () => {
  const r = await miniRouter({ workMs: 150, settleMs: 30 });
  assert.equal(await r.call(40), null);
  await sleep(300);
  const [line] = r.lines();
  assert.equal(line.status, CLIENT_GONE);
  assert.equal(line.undelivered, GONE_NOT_CHARGED);
  assert.deepEqual([r.settled.length, r.unsent.length], [0, 0]);
  assert.doesNotMatch(JSON.stringify(r.lines()), /private|cdcd/);
  await r.close();
});

test("a buyer who goes while the payment is being settled: logged, and passed on for a refund", async () => {
  const r = await miniRouter({ workMs: 30, settleMs: 200 });
  assert.equal(await r.call(110), null);
  await sleep(350);
  const [line] = r.lines();
  assert.equal(line.status, 200);
  assert.equal(line.undelivered, UNSENT_AFTER_SETTLEMENT);
  assert.equal(r.settled.length, 1);
  assert.deepEqual(r.unsent, [{ route: "call:ask", settlement: { transaction: TX, network: "eip155:8453" } }]);
  assert.doesNotMatch(JSON.stringify(r.lines()), /private|cdcd|abab/);   // the transaction goes to the undelivered list only
  await r.close();
});
