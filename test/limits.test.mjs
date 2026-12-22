import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createLimiter, limitsFromEnv, limitAlerts, spentOn, dayOf, LimitExceeded } from "../src/limits.mjs";

const limits = { inbound: { perCallUsd: 0.5, perDayUsd: 1 }, outbound: { perCallUsd: 0.05, perDayUsd: 0.1 } };
const DAY = Date.UTC(2026, 11, 22, 12);
function make(clock = { t: DAY }) {
  const file = join(mkdtempSync(join(tmpdir(), "limits-")), "sub", "payouts.jsonl");
  return { file, clock, l: createLimiter({ file, limits, now: () => clock.t }) };
}

test("a payout over the per-call limit is refused and not recorded", () => {
  const { l, file } = make();
  assert.throws(() => l.reserve("inbound", 0.51), (e) => e instanceof LimitExceeded && e.kind === "call");
  assert.equal(l.status().inbound.spentTodayUsd, 0);
  assert.deepEqual(spentOn(file, dayOf(DAY)), { inbound: 0, outbound: 0 });
});

test("payouts add up to the daily limit and no further", () => {
  const { l } = make();
  l.reserve("inbound", 0.5);
  l.reserve("inbound", 0.5); // exactly the limit
  assert.equal(l.check("inbound", 0.01).kind, "day");
  assert.throws(() => l.reserve("inbound", 0.01), LimitExceeded);
  assert.equal(l.status().inbound.spentTodayUsd, 1);
});

test("the corridors are counted apart", () => {
  const { l } = make();
  l.reserve("outbound", 0.05);
  l.reserve("outbound", 0.05);
  assert.throws(() => l.reserve("outbound", 0.01), LimitExceeded);
  l.reserve("inbound", 0.5);
});

test("the day's allowance returns at 00:00 UTC", () => {
  const { l, clock } = make();
  l.reserve("inbound", 0.5); l.reserve("inbound", 0.5);
  clock.t = Date.UTC(2026, 11, 22, 23, 59, 59);
  assert.ok(l.check("inbound", 0.1));
  clock.t = Date.UTC(2026, 11, 23, 0, 0, 0);
  assert.equal(l.check("inbound", 0.1), null);
  assert.equal(l.status().inbound.spentTodayUsd, 0);
});

test("a restart keeps the day's count (the ledger is read back)", () => {
  const { l, file, clock } = make();
  l.reserve("inbound", 0.4, { service: "ask" });
  l.reserve("inbound", 0.4);
  const again = createLimiter({ file, limits, now: () => clock.t });
  assert.equal(again.status().inbound.spentTodayUsd, 0.8);
  assert.throws(() => again.reserve("inbound", 0.3), LimitExceeded);
  const first = JSON.parse(readFileSync(file, "utf8").split("\n")[0]);
  assert.deepEqual({ day: first.day, corridor: first.corridor, usd: first.usd, service: first.service }, { day: "2026-12-22", corridor: "inbound", usd: 0.4, service: "ask" });
});

test("a damaged ledger line is skipped, not fatal", () => {
  const { l, file, clock } = make();
  l.reserve("inbound", 0.4);
  appendFileSync(file, "{not json\n");
  assert.equal(createLimiter({ file, limits, now: () => clock.t }).status().inbound.spentTodayUsd, 0.4);
});

test("a payout that cannot be recorded is not allowed", () => {
  const { file } = make();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, ""); // the ledger's directory is a plain file here: nothing can be written under it
  const l = createLimiter({ file: join(file, "payouts.jsonl"), limits, now: () => DAY });
  assert.throws(() => l.reserve("inbound", 0.1), (e) => !(e instanceof LimitExceeded));
  assert.equal(l.status().inbound.spentTodayUsd, 0);
});

test("limits come from the environment, with small defaults, and bad values stop the start", () => {
  assert.deepEqual(limitsFromEnv({}), { inbound: { perCallUsd: 0.5, perDayUsd: 5 }, outbound: { perCallUsd: 1.5, perDayUsd: 3 } });
  assert.equal(limitsFromEnv({ LIMIT_INBOUND_DAY_USD: "20" }).inbound.perDayUsd, 20);
  assert.throws(() => limitsFromEnv({ LIMIT_OUTBOUND_CALL_USD: "lots" }), /LIMIT_OUTBOUND_CALL_USD/);
});

test("the alerter warns at 80 % of the day and again at the limit", () => {
  const keys = (inb, out) => limitAlerts({ inbound: inb, outbound: out }, limits).map((a) => a.key);
  assert.deepEqual(keys(0.79, 0), []);
  assert.deepEqual(keys(0.8, 0), ["limit-inbound-near"]);
  assert.deepEqual(keys(1, 0.1), ["limit-inbound-reached", "limit-outbound-reached"]);
});
