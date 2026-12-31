import test from "node:test";
import assert from "node:assert/strict";
import { statusBody, cachedStatus } from "../src/status.mjs";
import { createUpstreamCheck } from "../src/upstream.mjs";

const urlOf = (id) => `https://gw/${id}`;

test("visitors to /status never cause a gateway request", async () => {
  let fetches = 0, t = 1_000_000;
  const selling = createUpstreamCheck({ now: () => t, fetchImpl: async () => { fetches++; return { status: 402 }; } });
  await selling(urlOf("ask"));                    // a buyer's call asked the gateway once
  assert.equal(fetches, 1);
  const status = cachedStatus(() => statusBody({ ids: ["ask", "research"], off: new Set(), urlOf, peek: selling.peek, quoting: true,
    dayLimitReached: () => false, latency: { ask: 12_345.6 }, now: t }), { ttlMs: 30_000, now: () => t });
  for (let i = 0; i < 1000; i++) { t += 100; status(); }   // a thousand visitors over 100 s
  assert.equal(fetches, 1);
  const body = status();
  assert.deepEqual(body.services.ask, { ready: true, typicalLatencyMs: 12_346, checkedAt: new Date(1_000_000).toISOString() });
  assert.deepEqual(body.services.research, { ready: null, typicalLatencyMs: null, checkedAt: null });  // not asked recently: not guessed
});

test("the answer is built once per cache period", () => {
  let builds = 0, t = 0;
  const status = cachedStatus(() => ({ n: ++builds }), { ttlMs: 30_000, now: () => t });
  for (; t < 90_000; t += 1_000) status();
  assert.equal(builds, 3);
});

test("not ready, and why: switched off, not quoting, the day's payout limit, a gateway that is not offering", () => {
  const peek = (u) => ({ at: 5, result: u.endsWith("down") ? { ok: false, reason: "the Kaspa service answered 503" } : { ok: true } });
  const b = (over) => statusBody({ ids: ["a", "down"], off: new Set(), urlOf, peek, quoting: true, dayLimitReached: () => false, latency: {}, now: 9, ...over });
  assert.equal(b().services.a.ready, true);
  assert.deepEqual([b().services.down.ready, b().services.down.reason], [false, "the Kaspa service answered 503"]);
  assert.equal(b({ off: new Set(["a"]) }).services.a.reason, "switched off");
  assert.match(b({ quoting: false, dayLimitReached: () => assert.fail("not asked without a rate") }).services.a.reason, /not quoting/);
  assert.match(b({ dayLimitReached: () => true }).services.a.reason, /payout limit for the day/);
});

test("the router's own refresh asks only the gateways whose last answer is old", async () => {
  const asked = [];
  let t = 0;
  const selling = createUpstreamCheck({ now: () => t, ttlMs: 60_000, fetchImpl: async (u) => { asked.push(u); return { status: 402 }; } });
  await selling(urlOf("busy"));
  t = 5 * 60_000;
  await selling(urlOf("busy"));                     // a buyer again: fresh
  t = 9 * 60_000;
  await selling.refreshOlderThan([urlOf("busy"), urlOf("quiet")], 10 * 60_000);
  assert.deepEqual(asked, [urlOf("busy"), urlOf("busy"), urlOf("quiet")]);
  await selling.refreshOlderThan([urlOf("busy"), urlOf("quiet")], 10 * 60_000);   // both fresh now: nothing
  assert.equal(asked.length, 3);
});
