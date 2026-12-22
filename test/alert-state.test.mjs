import test from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/alert-state.mjs";

const H = 3600_000;
const A = (key, text = key) => ({ key, text });

test("an alert posts once, however its text moves, then every six hours, then once when it clears", () => {
  let st = {}, posts = [];
  const run = (alerts, t) => { const d = decide(st, alerts, t); st = d.state; if (d.post) posts.push([t / H, d.post]); };
  run([A("rebalancer-stale", "last run 11m ago")], 1 * H);
  run([A("rebalancer-stale", "last run 14m ago")], 1.05 * H); // the text changed, the alert did not
  run([A("rebalancer-stale", "last run 300m ago")], 6.9 * H);
  run([A("rebalancer-stale", "last run 303m ago")], 7 * H); // six hours after the first post
  run([A("rebalancer-stale")], 7.05 * H);
  run([], 8 * H);
  run([], 8.05 * H);
  assert.deepEqual(posts, [[1, "changed"], [7, "reminder"], [8, "cleared"]]);
});

test("a second alert joining, or one of two leaving, posts", () => {
  const a = decide({}, [A("float-low")], 0);
  const b = decide(a.state, [A("float-low"), A("router-down")], 1000);
  const c = decide(b.state, [A("router-down")], 2000);
  assert.deepEqual([a.post, b.post, c.post], ["changed", "changed", "changed"]);
});

test("nothing wrong and nothing before: no post", () => {
  assert.equal(decide({}, [], 5 * H).post, null);
  assert.equal(decide({ alerts: ["old text format"] }, [], 5 * H).post, null);
});
