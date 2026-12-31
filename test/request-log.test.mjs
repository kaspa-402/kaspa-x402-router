import test from "node:test";
import assert from "node:assert/strict";
import { routeOf, paymentOf, requestRecord, ownPayers, typicalLatency } from "../src/request-log.mjs";

const services = { ask: {}, research: {} };
const header = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

test("routes are named by service, never by their input", () => {
  assert.equal(routeOf("/call/ask", { q: "a private question" }, services), "call:ask");
  assert.equal(routeOf("/call", { service: "research", asset: "krc20:X" }, services), "call:research");
  assert.equal(routeOf("/call", {}, services), "call:(none)");
  assert.equal(routeOf("/call/whatever-someone-typed", {}, services), "call:(unknown)");
  assert.equal(routeOf("/call", { service: "constructor" }, services), "call:(unknown)");
  assert.equal(routeOf("/openapi.json"), "/openapi.json");
  assert.equal(routeOf("/status"), "/status");
  assert.equal(routeOf("/outbound", { target: "x" }), "outbound");
});

test("other paths are not logged", () => {
  assert.equal(routeOf("/health"), null);
  assert.equal(routeOf("/favicon.ico"), null);
  assert.equal(routeOf("/call/ask/extra"), null);
  assert.equal(requestRecord({ path: "/health", status: 200 }), null);
});

test("payment: present or not, and the network of a v2 payment", () => {
  assert.deepEqual(paymentOf({}), { paid: false });
  assert.deepEqual(paymentOf({ "payment-signature": header({ accepted: { network: "eip155:137" } }) }), { paid: true, network: "eip155:137" });
  assert.deepEqual(paymentOf({ "x-payment": "not base64 json" }), { paid: true });
  assert.deepEqual(paymentOf({ "payment-signature": header({ accepted: { network: "x".repeat(500) } }) }), { paid: true });
});

test("a record holds the time, route, status and payment, and nothing about the caller", () => {
  const rec = requestRecord({
    path: "/call/ask", query: { q: "secret" }, status: 402, now: 1_800_000_000_000, services,
    headers: { "user-agent": "agent/1", "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" },
  });
  assert.deepEqual(rec, { ts: 1_800_000_000, route: "call:ask", status: 402, paid: false });
  assert.doesNotMatch(JSON.stringify(rec), /secret|203\.0|agent/);
});

test("own: whether the payer is one of the operator's addresses, and never the address", () => {
  const ours = "0x" + "ab".repeat(20), theirs = "0x" + "cd".repeat(20);
  const own = ownPayers({ OWN_PAYERS: ` ${ours.toUpperCase().replace("0X", "0x")} , ` });
  const pay = (from, extra = {}) => ({ "payment-signature": header({ accepted: { network: "eip155:8453" }, payload: { authorization: { from }, ...extra } }) });
  assert.deepEqual(paymentOf(pay(ours), own), { paid: true, network: "eip155:8453", own: true });
  assert.deepEqual(paymentOf(pay(theirs), own), { paid: true, network: "eip155:8453", own: false });
  assert.deepEqual(paymentOf({ "payment-signature": header({ accepted: { network: "eip155:8453" }, payload: { permit2Authorization: { from: ours } } }) }, own),
    { paid: true, network: "eip155:8453", own: true });
  // no configured addresses, or a payment whose payer cannot be read: `own` is left out, not guessed
  assert.deepEqual(paymentOf(pay(theirs)), { paid: true, network: "eip155:8453" });
  assert.deepEqual(paymentOf({ "x-payment": "not base64 json" }, own), { paid: true });
  assert.deepEqual(paymentOf({}, own), { paid: false });
  const rec = requestRecord({ path: "/call/ask", query: {}, status: 200, now: 1_800_000_000_000, services, headers: pay(theirs), own, ms: 1234.6 });
  assert.deepEqual(rec, { ts: 1_800_000_000, route: "call:ask", status: 200, paid: true, network: "eip155:8453", own: false, ms: 1235 });
  assert.doesNotMatch(JSON.stringify(rec), /cdcd|abab/i);
});

test("ms is recorded when it is a number and left out otherwise", () => {
  assert.equal(requestRecord({ path: "/call/ask", query: {}, status: 402, services, headers: {}, ms: 3.2 }).ms, 3);
  assert.ok(!("ms" in requestRecord({ path: "/call/ask", query: {}, status: 402, services, headers: {} })));
});

test("typical latency: the median of the operator's own served paid calls, and none without enough of them", () => {
  const now = 1_800_000_000_000, ts = 1_800_000_000 - 3600;
  const own = (route, ms, extra = {}) => ({ ts, route, status: 200, paid: true, own: true, ms, ...extra });
  const lines = [
    ...[900, 1000, 1100, 5000, 1200].map((ms) => own("call:ask", ms)),
    ...[10, 20, 30, 40].map((ms) => own("call:ghost", ms)),                    // four: not enough
    ...[1, 2, 3, 4, 5, 6].map((ms) => own("call:cluster", ms)),
    own("call:ask", 1, { own: false }), own("call:ask", 1, { status: 424 }),   // a buyer's call, a failed call: not counted
    own("call:ask", 1, { ts: ts - 40 * 86400 }), { ts, route: "call:ask", status: 402, paid: false, ms: 2 }, null,
  ];
  assert.deepEqual(typicalLatency(lines, { now }), { ask: 1100, cluster: 4 });
  assert.deepEqual(typicalLatency([], { now }), {});
});

test("typical latency counts only the most recent twenty of the operator's calls", () => {
  const now = 1_800_000_000_000, t0 = 1_800_000_000 - 86400;
  const own = (ms, i) => ({ ts: t0 + i, route: "call:ask", status: 200, paid: true, own: true, ms });
  const slow = Array.from({ length: 30 }, (_, i) => own(50_000, i));
  const fast = Array.from({ length: 11 }, (_, i) => own(13_000 + i, 100 + i));
  assert.deepEqual(typicalLatency([...slow, ...fast], { now }), { ask: 13_010 });          // 9 slow + 11 fast: the middle is fast
  assert.deepEqual(typicalLatency([...fast, ...slow], { now }), { ask: 13_010 });          // by time, not by place in the log
  assert.deepEqual(typicalLatency([...slow, ...fast.slice(0, 10)], { now }), { ask: 31_505 }); // 10 and 10
  assert.deepEqual(typicalLatency([...slow, ...fast], { now, last: 100 }), { ask: 50_000 });
});
