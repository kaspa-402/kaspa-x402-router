import test from "node:test";
import assert from "node:assert/strict";
import { createUpstreamCheck, servicesOff } from "../src/upstream.mjs";

const answering = (status, calls) => async () => { calls.n++; return { status }; };

test("a gateway that offers (402) is selling; anything else is not", async () => {
  for (const [status, ok] of [[402, true], [503, false], [500, false], [200, false], [404, false]]) {
    const calls = { n: 0 };
    const r = await createUpstreamCheck({ fetchImpl: answering(status, calls) })("https://gw.example/exact");
    assert.equal(r.ok, ok, String(status));
    if (!ok) assert.match(r.reason, new RegExp(String(status)));
  }
});

test("no answer is not selling", async () => {
  const r = await createUpstreamCheck({ fetchImpl: async () => { throw new Error("timeout"); } })("https://gw.example/exact");
  assert.deepEqual(r, { ok: false, reason: "the Kaspa service did not answer" });
});

test("the answer is kept for the ttl, per url, then asked again", async () => {
  const calls = { n: 0 }; let t = 0; let status = 402;
  const selling = createUpstreamCheck({ fetchImpl: async () => { calls.n++; return { status }; }, now: () => t, ttlMs: 30_000 });
  assert.equal((await selling("https://a/exact")).ok, true);
  status = 503; t = 29_000;
  assert.equal((await selling("https://a/exact")).ok, true);   // still the kept answer
  assert.equal(calls.n, 1);
  assert.equal((await selling("https://b/exact")).ok, false);  // another url is asked
  t = 31_000;
  assert.equal((await selling("https://a/exact")).ok, false);  // asked again after the ttl
  assert.equal(calls.n, 3);
});

test("SERVICES_OFF", () => {
  assert.deepEqual([...servicesOff({ SERVICES_OFF: " ask, embed ,," })], ["ask", "embed"]);
  assert.equal(servicesOff({}).size, 0);
});
