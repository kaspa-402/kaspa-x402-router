import test from "node:test";
import assert from "node:assert/strict";
import { planRebalance } from "../src/rebalance-plan.mjs";

const KAS = 100_000_000n;
const k = (n) => BigInt(Math.round(n * 1e8));
const min = 8n * KAS;

test("healthy: the largest payer coin covers the minimum and the coins are few", () => {
  const p = planRebalance({ payer: [k(87.4), k(0.2)], payee: [k(7)], minUtxo: min });
  assert.equal(p.action, "healthy");
});

test("the state found on 22 December: 449 small payer coins are swept, payee untouched", () => {
  const payer = [k(0.604), ...Array(448).fill(k(0.195))];
  const p = planRebalance({ payer, payee: [k(5), k(2.72)], minUtxo: min });
  assert.equal(p.action, "sweep");
  assert.equal(p.usePayer, true);
  assert.equal(p.usePayee, false);
  assert.equal(p.total, k(0.604) + 448n * k(0.195));
});

test("change coins are picked up: too many payer coins trigger a sweep even when one is large", () => {
  const payer = [k(50), ...Array(25).fill(k(0.195))];
  const p = planRebalance({ payer, payee: [], minUtxo: min, maxPayerCoins: 20 });
  assert.equal(p.action, "sweep");
  assert.match(p.reason, /26 coins/);
  assert.equal(planRebalance({ payer: [k(50), ...Array(19).fill(k(0.195))], payee: [], minUtxo: min, maxPayerCoins: 20 }).action, "healthy");
});

test("the payee's coins join only when the payer alone is short", () => {
  const p = planRebalance({ payer: [k(3), k(2)], payee: [k(6), k(1)], minUtxo: min });
  assert.equal(p.action, "sweep");
  assert.equal(p.usePayee, true);
  assert.equal(p.total, k(12));
  // payer alone holds the minimum plus the buffer: payee stays where it is
  assert.equal(planRebalance({ payer: [k(5), k(4)], payee: [k(6)], minUtxo: min }).usePayee, false);
});

test("starved: payer and payee together hold less than the minimum", () => {
  const p = planRebalance({ payer: [k(1)], payee: [k(2)], minUtxo: min });
  assert.equal(p.action, "starved");
  assert.equal(p.total, k(3));
  assert.equal(planRebalance({ payer: [], payee: [], minUtxo: min }).action, "starved");
});

test("coins below the dust size are left out of every sum", () => {
  const p = planRebalance({ payer: [k(7.9995), 50_000n, 50_000n], payee: [], minUtxo: min });
  assert.equal(p.action, "starved");
  assert.equal(p.total, k(7.9995));
});
