import test from "node:test";
import assert from "node:assert/strict";
import { offersOf, offerProblem, probeTarget, createTargetHealth, targetAlerts, served, FAILED_BASE_CALL } from "../src/target-health.mjs";
import { BASE_TARGETS, outboundTargets, buildTargetUrl } from "../src/services.mjs";

const NET = "eip155:8453";
const header = (accepts) => Buffer.from(JSON.stringify({ x402Version: 2, accepts })).toString("base64");
const exact = (amount, network = NET) => ({ scheme: "exact", network, amount: String(amount) });
const answer = (status, accepts, body = "") => async () => ({ status, headers: new Headers(accepts ? { "payment-required": header(accepts) } : {}), text: async () => body });

test("offers are read from the header, or from the body of an older 402", () => {
  assert.deepEqual(offersOf(header([exact(1000)]), ""), [exact(1000)]);
  assert.deepEqual(offersOf("", JSON.stringify({ x402Version: 1, accepts: [{ scheme: "exact", network: "base", maxAmountRequired: "1000" }] })).length, 1);
  assert.equal(offersOf("", "<html>"), null);
});

test("an offer the router can pay: exact, on its network, at or under the listed price", () => {
  assert.equal(offerProblem({ status: 402, offers: [exact(10000)] }, 0.01, NET), null);
  assert.equal(offerProblem({ status: 402, offers: [exact(5000), exact(5000, "eip155:137")] }, 0.01, NET), null);
});

test("what the free check catches", () => {
  assert.match(offerProblem({ status: 500, offers: null }, 0.01, NET), /answered 500/);
  assert.match(offerProblem({ status: 200, offers: null }, 0.01, NET), /answered 200/);
  assert.match(offerProblem({ status: 402, offers: null }, 0.01, NET), /no offer/);
  // the scheme the router does not speak (how deepgram's offer looked on 2026-12-25)
  assert.match(offerProblem({ status: 402, offers: [{ scheme: "upto", network: NET, amount: "1000000" }] }, 1, NET), /no 'exact' offer.*upto/);
  assert.match(offerProblem({ status: 402, offers: [exact(10000, "eip155:137")] }, 0.01, NET), /no 'exact' offer/);
  assert.match(offerProblem({ status: 402, offers: [exact(20000)] }, 0.01, NET), /above its listed/);
  assert.match(offerProblem({ status: 402, offers: [{ scheme: "exact", network: NET }] }, 0.01, NET), /no amount/);
});

test("the free check sends the target's example input, unpaid, with its own method", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push([url, init.method, init.body]); return answer(402, [exact(10000)])(); };
  const r = await probeTarget(BASE_TARGETS.thegraph, { network: NET, fetchImpl });
  assert.deepEqual(r, { ok: true });
  assert.match(seen[0][0], /subgraphs\/id\/5zvR/);
  assert.equal(seen[0][1], "POST");
  assert.match(seen[0][2], /_meta/);
  assert.deepEqual(await probeTarget(BASE_TARGETS.exa, { network: NET, fetchImpl: async () => { throw new Error("timeout"); } }), { ok: false, reason: "did not answer an unpaid request" });
});

test("every listed target has an example input that builds its URL", () => {
  for (const [name, t] of Object.entries(BASE_TARGETS)) {
    assert.ok(t.probe, name);
    const { body, ...params } = t.probe;
    assert.doesNotThrow(() => buildTargetUrl(t, params), name);
    if ((t.method || "GET") === "POST") assert.ok(body, `${name} needs an example body`);
  }
});

test("the targets taken out on 2026-12-25 are gone, and the test target is offered only on request", () => {
  for (const gone of ["deepgram", "tripadvisor", "alchemy", "echo"]) assert.equal(BASE_TARGETS[gone], undefined, gone);
  assert.equal(outboundTargets({}).echo, undefined);
  assert.equal(outboundTargets({ ECHO_URL: "http://localhost:4403/echo" }).echo.url, "http://localhost:4403/echo");
  assert.deepEqual(Object.keys(outboundTargets({})).sort(), ["coingecko", "exa", "parallel", "perplexity", "thegraph"]);
});

test("status: not checked, then what the free check said; a failed check is asked again sooner", async () => {
  let t = 0, up = false, asked = 0;
  const fetchImpl = async () => { asked++; return up ? answer(402, [exact(10000)])() : answer(503)(); };
  const h = createTargetHealth({ targets: { a: { url: "https://a.example/x", usd: 0.01, probe: {} } }, network: NET, fetchImpl, now: () => t, everyMs: 600_000, retryMs: 60_000 });
  assert.deepEqual(h.status().a, { ok: false, reason: "not checked yet" });
  await h.probeDue();
  assert.equal(h.status().a.ok, false);
  assert.match(h.status().a.reason, /answered 503/);
  t = 30_000; await h.probeDue(); assert.equal(asked, 1);          // not due yet
  up = true; t = 61_000; await h.probeDue(); assert.equal(asked, 2);
  assert.equal(h.status().a.ok, true);
  t = 300_000; await h.probeDue(); assert.equal(asked, 2);         // passed: asked again only after everyMs
  t = 662_000; await h.probeDue(); assert.equal(asked, 3);
});

test("two failed paid calls in a row take a target off, whatever the free check says; a served call resets the count", async () => {
  const h = createTargetHealth({ targets: { a: { url: "https://a.example/x", usd: 0.01, probe: {} } }, network: NET, fetchImpl: answer(402, [exact(10000)]), now: () => 0 });
  await h.probeDue();
  h.paid("a", false);
  assert.equal(h.status().a.ok, true);
  h.paid("a", true); h.paid("a", false);
  assert.equal(h.status().a.ok, true);
  h.paid("a", false);
  assert.deepEqual(h.status().a, { ok: false, reason: "its last 2 paid calls failed" });
  await h.probeDue();
  assert.equal(h.status().a.ok, false);
});

test("a Base answer is a result only when it is 2xx; a failed call is answered 424, which the gateway does not retry", () => {
  for (const [status, ok] of [[200, true], [204, true], [301, false], [402, false], [403, false], [500, false]]) assert.equal(served({ status }), ok, String(status));
  assert.equal(served(undefined), false);
  assert.ok(FAILED_BASE_CALL >= 400 && FAILED_BASE_CALL < 500);
});

test("alerts: one per target that is off; a target not yet checked is not an alert", () => {
  const alerts = targetAlerts({ a: { ok: true }, b: { ok: false, reason: "answered 500 to an unpaid request, not 402" }, c: { ok: false, reason: "not checked yet" } });
  assert.deepEqual(alerts.map((a) => a.key), ["base-target-off-b"]);
  assert.match(alerts[0].text, /answered 500/);
  assert.deepEqual(targetAlerts(undefined), []);
});
