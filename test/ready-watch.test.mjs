import test from "node:test";
import assert from "node:assert/strict";
import { readyChecks, probeReady, notReadySince, readyAlerts } from "../src/ready-watch.mjs";
import { decide } from "../src/alert-state.mjs";

const MIN = 60_000, H = 3600_000;

test("configuration: nothing is watched without a base url", () => {
  assert.deepEqual(readyChecks({ READY_CHECKS: "ask" }).checks, []);
  const c = readyChecks({ READY_BASE_URL: "https://b.example/", READY_CHECKS: " ask, chat?model=fast ,," });
  assert.deepEqual([c.base, c.checks, c.afterMs], ["https://b.example", ["ask", "chat?model=fast"], 15 * MIN]);
  assert.equal(readyChecks({ READY_BASE_URL: "https://b.example", READY_ALERT_AFTER_MIN: "5" }).afterMs, 5 * MIN);
});

test("probe: ready, not ready with its reason, an error status, no answer", async () => {
  const f = async (url) => {
    if (url.endsWith("/ready/ask")) return new Response(JSON.stringify({ ready: false, reason: "knowledge_base_unavailable" }));
    if (url.endsWith("/ready/ghost")) return new Response(JSON.stringify({ ready: true }));
    if (url.endsWith("/ready/embed")) return new Response("x", { status: 502 });
    throw new Error("down");
  };
  assert.deepEqual(await probeReady("https://b.example", ["ask", "ghost", "embed", "chat?model=fast"], f), [
    { check: "ask", ready: false, reason: "knowledge_base_unavailable" },
    { check: "ghost", ready: true },
    { check: "embed", ready: false, reason: "readiness answered 502" },
    { check: "chat?model=fast", ready: false, reason: "readiness did not answer" },
  ]);
});

test("the clock of a check starts when it is first seen not ready and stops when it is ready", () => {
  const down = [{ check: "ask", ready: false, reason: "x" }, { check: "ghost", ready: true }];
  const s1 = notReadySince({}, down, 1000);
  assert.deepEqual(s1, { ask: 1000 });
  assert.deepEqual(notReadySince(s1, down, 9000), { ask: 1000 });                       // keeps its start
  assert.deepEqual(notReadySince(s1, [{ check: "ask", ready: true }], 9000), {});       // recovered
  assert.deepEqual(notReadySince({ ask: 1000, gone: 5 }, down, 9000), { ask: 1000 });   // no longer watched
});

test("no alert before 15 minutes, one after", () => {
  const results = [{ check: "ask", ready: false, reason: "knowledge_base_unavailable" }];
  const since = { ask: 0 };
  assert.deepEqual(readyAlerts(since, results, 14 * MIN), []);
  const a = readyAlerts(since, results, 15 * MIN);
  assert.equal(a.length, 1);
  assert.equal(a[0].key, "not-ready-ask");
  assert.match(a[0].text, /'ask' NOT READY for 15m — knowledge_base_unavailable/);
  assert.match(readyAlerts(since, results, 20 * 24 * H + 3 * H)[0].text, /for 20d 3h/);
});

test("with the alerter's rule: notified once, then every six hours, and once when it clears", () => {
  const down = [{ check: "ask", ready: false, reason: "knowledge_base_unavailable" }];
  let state = { keys: [], lastPost: 0 }, since = {};
  const posts = [];
  // a run every 3 minutes for 13 hours; the service recovers at hour 13
  for (let t = 0; t <= 13 * H + 6 * MIN; t += 3 * MIN) {
    const results = t >= 13 * H ? [{ check: "ask", ready: true }] : down;
    since = notReadySince(since, results, t);
    const d = decide(state, readyAlerts(since, results, t), t, 6 * H);
    if (d.post) posts.push([d.post, t / MIN]);
    state = d.state;
  }
  assert.deepEqual(posts, [["changed", 15], ["reminder", 375], ["reminder", 735], ["cleared", 780]]);
});

test("a short outage never notifies", () => {
  let state = { keys: [], lastPost: 0 }, since = {}; const posts = [];
  for (let t = 0; t <= H; t += 3 * MIN) {
    const results = [{ check: "ask", ready: t >= 12 * MIN, reason: "x" }];
    since = notReadySince(since, results, t);
    const d = decide(state, readyAlerts(since, results, t), t, 6 * H);
    if (d.post) posts.push(d.post);
    state = d.state;
  }
  assert.deepEqual(posts, []);
});

test("a second service going down while one is already down notifies at once (after its own 15 minutes)", () => {
  const since = { ask: 0, embed: 60 * MIN };
  const results = [{ check: "ask", ready: false, reason: "a" }, { check: "embed", ready: false, reason: "b" }];
  const before = decide({ keys: ["not-ready-ask"], lastPost: 15 * MIN }, readyAlerts(since, results, 74 * MIN), 74 * MIN, 6 * H);
  assert.equal(before.post, null);
  const after = decide(before.state, readyAlerts(since, results, 75 * MIN), 75 * MIN, 6 * H);
  assert.equal(after.post, "changed");
});
