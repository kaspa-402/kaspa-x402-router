import test from "node:test";
import assert from "node:assert/strict";
import { createUpstreamCheck, servicesOff, createInputCheck, gatewayRequestUrl, badInputAnswer } from "../src/upstream.mjs";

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

const gw = (status, body, calls = { n: 0 }) => async () => { calls.n++; return { status, json: async () => { if (body === undefined) throw new Error("not json"); return body; } }; };

test("an input the gateway refuses is refused with its reason; nothing else is", async () => {
  const why = "This service answers questions about Kaspa. Your question does not appear to be about Kaspa, so no payment is asked.";
  assert.equal(await createInputCheck({ fetchImpl: gw(400, { ok: false, error: "bad_input", detail: why }) })("https://gw/exact?q=x"), why);
  assert.equal(await createInputCheck({ fetchImpl: gw(400, { ok: false, error: "bad_input" }) })("https://gw/exact?q=x"), "the input cannot be served");
  // the offer, an outage, another kind of 400, an answer that is not JSON, no answer at all: not a refusal of the input
  for (const f of [gw(402, {}), gw(503, { error: "bad_input" }), gw(400, { error: "bad_request_url" }), gw(400, undefined), gw(200, { error: "bad_input" }),
    async () => { throw new Error("timeout"); }]) {
    assert.equal(await createInputCheck({ fetchImpl: f })("https://gw/exact?q=x"), null);
  }
});

test("the reason is one plain line", async () => {
  const r = await createInputCheck({ fetchImpl: gw(400, { error: "bad_input", detail: "line one\n\tline two " + "x".repeat(400) }) })("https://gw/exact?q=x");
  assert.ok(!/[\n\t]/.test(r) && r.length <= 300 && r.startsWith("line one line two"));
});

test("the same request asks the gateway once within the ttl, and the store is bounded", async () => {
  const calls = { n: 0 }; let t = 0;
  const refusal = createInputCheck({ fetchImpl: gw(400, { error: "bad_input", detail: "no" }, calls), now: () => t, ttlMs: 30_000, max: 2 });
  assert.equal(await refusal("https://gw/exact?q=a"), "no");      // the unpaid request
  t = 5_000; assert.equal(await refusal("https://gw/exact?q=a"), "no");   // the paid one that follows
  assert.equal(calls.n, 1);
  await refusal("https://gw/exact?q=b"); await refusal("https://gw/exact?q=c");   // q=a is pushed out
  await refusal("https://gw/exact?q=a");
  assert.equal(calls.n, 4);
});

test("the gateway is asked the declared parameters only, and not at all without input", () => {
  const info = { params: { q: { required: true }, lang: {} } };
  assert.equal(gatewayRequestUrl("https://gw/exact", info, {}), null);                       // a probe without input
  assert.equal(gatewayRequestUrl("https://gw/exact", info, { q: "  " }), null);
  assert.equal(gatewayRequestUrl("https://gw/exact", info, { q: "How do I bake bread?", service: "ask", evil: "1" }), "https://gw/exact?q=How+do+I+bake+bread%3F");
  assert.equal(gatewayRequestUrl("https://gw/exact", info, { q: "a", lang: "en" }), "https://gw/exact?q=a&lang=en");
});

test("the buyer is told why, and that nothing was charged", () => {
  assert.deepEqual(badInputAnswer("not about Kaspa"), { ok: false, error: "this request cannot be served — you were not charged", reason: "not about Kaspa" });
});
