import test from "node:test";
import assert from "node:assert/strict";
import { routeOf, paymentOf, requestRecord } from "../src/request-log.mjs";

const services = { ask: {}, research: {} };
const header = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

test("routes are named by service, never by their input", () => {
  assert.equal(routeOf("/call/ask", { q: "a private question" }, services), "call:ask");
  assert.equal(routeOf("/call", { service: "research", asset: "krc20:X" }, services), "call:research");
  assert.equal(routeOf("/call", {}, services), "call:(none)");
  assert.equal(routeOf("/call/whatever-someone-typed", {}, services), "call:(unknown)");
  assert.equal(routeOf("/call", { service: "constructor" }, services), "call:(unknown)");
  assert.equal(routeOf("/openapi.json"), "/openapi.json");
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
