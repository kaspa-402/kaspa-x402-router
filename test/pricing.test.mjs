import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPricer, RateUnavailable, SOURCES, DEFAULT_SOURCES } from "../src/pricing.mjs";

// A pricer over fake sources: `answers` maps a source name to a price, or to null for "no answer".
function fake(answers, opts = {}) {
  const clock = { t: 1_000_000 };
  const sources = Object.fromEntries(Object.keys(answers).map((n) => [n, { url: `http://${n}/`, parse: (j) => j.price }]));
  const fetchImpl = async (url) => {
    const v = answers[new URL(url).hostname];
    if (v == null) throw new Error("down");
    return { ok: true, json: async () => ({ price: v }) };
  };
  return { clock, answers, p: createPricer({ sources, fetchImpl, now: () => clock.t, maxAgeMs: 180_000, margin: 0.2, ...opts }) };
}

test("two fresh sources that agree give a price, at the higher of them", async () => {
  const { p } = fake({ a: 0.0200, b: 0.0204 });
  await p.refresh();
  assert.equal(p.rate().rate, 0.0204);
  assert.equal(p.rate().low, 0.02);
  assert.equal(p.priceUsd(0.10), "$0.12"); // the service's own price is above the 0.5-KAS floor
  assert.equal(p.priceUsd(0.001), "$0.02"); // floor: 0.5 × 0.0204 × 1.2 = 0.01224 → up to the cent
});

test("before any source has answered there is no price (no built-in rate)", () => {
  const { p } = fake({ a: 0.02, b: 0.02 });
  assert.throws(() => p.priceUsd(0.10), RateUnavailable);
  assert.equal(p.info().kasUsd, null);
});

test("one source alone is not enough, whatever minSources says", async () => {
  const { p } = fake({ a: 0.02, b: null }, { minSources: 1 });
  await p.refresh();
  assert.throws(() => p.priceUsd(0.10), /1 of 2 sources/);
});

test("a rate older than the set age is refused, and comes back when the sources do", async () => {
  const { p, clock, answers } = fake({ a: 0.02, b: 0.02 });
  await p.refresh();
  clock.t += 180_000;
  assert.equal(p.priceUsd(0.10), "$0.12"); // exactly at the age limit: still good
  clock.t += 1;
  assert.throws(() => p.priceUsd(0.10), RateUnavailable);
  answers.a = null; answers.b = null; // both sources down: a refresh changes nothing
  await p.refresh();
  assert.throws(() => p.priceUsd(0.10), RateUnavailable);
  answers.a = 0.021; answers.b = 0.021;
  await p.refresh();
  assert.equal(p.rate().rate, 0.021);
});

test("one source going quiet leaves the price to the others; two going quiet stops it", async () => {
  const { p, clock, answers } = fake({ a: 0.02, b: 0.02, c: 0.02 });
  await p.refresh();
  answers.c = null;
  clock.t += 200_000;
  await p.refresh();
  assert.deepEqual(p.rate().used.sort(), ["a", "b"]);
  answers.b = null;
  clock.t += 200_000;
  await p.refresh();
  assert.throws(() => p.rate(), RateUnavailable);
});

test("two sources that disagree by more than the spread give no price", async () => {
  const { p } = fake({ a: 0.020, b: 0.030 });
  await p.refresh();
  assert.throws(() => p.priceUsd(0.10), /disagree/);
});

test("an outlier among three is left out; the other two set the rate", async () => {
  const { p } = fake({ a: 0.0200, b: 0.0202, c: 0.0500 });
  await p.refresh();
  const r = p.rate();
  assert.equal(r.rate, 0.0202);
  assert.deepEqual(r.used.sort(), ["a", "b"]);
});

test("a source that answers nonsense is ignored", async () => {
  const { p } = fake({ a: 0.02, b: 0.02, c: -1 }, { sources: undefined });
  const q = createPricer({
    sources: { a: { url: "http://a/", parse: () => 0.02 }, b: { url: "http://b/", parse: () => 0.02 }, c: { url: "http://c/", parse: SOURCES.mexc.parse } },
    fetchImpl: async () => ({ ok: true, json: async () => ({ price: "0" }) }),
  });
  await q.refresh();
  assert.deepEqual(q.rate().used.sort(), ["a", "b"]);
  await p.refresh();
});

test("the most KAS a call may cost follows the lowest agreeing rate, with slack, and the 0.5-KAS floor", async () => {
  const { p } = fake({ a: 0.020, b: 0.0204 });
  await p.refresh();
  assert.equal(p.maxSompi(0.10), 550_000_000n); // 0.10 / 0.020 = 5 KAS, +10 %
  assert.equal(p.maxSompi(0.001), 55_000_000n); // the floor, +10 %
  assert.equal(p.costUsd(0.10), 0.10);
  assert.equal(p.costUsd(0.001), 0.5 * 0.0204);
});

test("the parsers read each source's real answer shape", () => {
  assert.equal(SOURCES["kaspa-api"].parse({ price: 0.02091022 }), 0.02091022);
  assert.equal(SOURCES.kraken.parse({ result: { KASUSD: { c: ["0.020850000", "3475.1"] } }, error: [] }), 0.02085);
  assert.equal(SOURCES.kucoin.parse({ code: "200000", data: { price: "0.02089" } }), 0.02089);
  assert.equal(SOURCES.mexc.parse({ symbol: "KASUSDT", price: "0.020895" }), 0.020895);
  assert.equal(SOURCES.gate.parse([{ currency_pair: "KAS_USDT", last: "0.02089" }]), 0.02089);
  assert.equal(SOURCES.kraken.parse({ error: ["EGeneral:Too many requests"] }), null);
  assert.ok(DEFAULT_SOURCES.length >= 2 && DEFAULT_SOURCES.every((n) => SOURCES[n]));
});

test("the source holds no hard-coded rate", () => {
  const src = readFileSync(new URL("../src/pricing.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /FALLBACK/i);
  assert.doesNotMatch(src, /\|\|\s*0\.\d+/); // no `rate || 0.03`
});
