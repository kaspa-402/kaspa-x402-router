import test from "node:test";
import assert from "node:assert/strict";
import { USDC, usdcWatch, usdcBalance, usdcAlerts } from "../src/usdc-watch.mjs";
import { decide } from "../src/alert-state.mjs";

test("configuration: $2 by default, the network's USDC contract, 0 turns it off", () => {
  const w = usdcWatch({ EVM_NETWORK: "eip155:8453", EVM_RPC_URL: "https://rpc.example", HOME: "/h" });
  assert.deepEqual([w.minUsd, w.token, w.rpcUrl], [2, USDC["eip155:8453"], "https://rpc.example"]);
  assert.equal(usdcWatch({ OUTBOUND_MIN_USDC: "0" }).minUsd, 0);
  assert.equal(usdcWatch({ EVM_NETWORK: "eip155:1" }).token, undefined);
  assert.throws(() => usdcWatch({ OUTBOUND_MIN_USDC: "x" }));
});

test("balance: asks the token for balanceOf(payer) and reads six decimals", async () => {
  let sent;
  const f = async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ result: "0x" + (5_610_000).toString(16).padStart(64, "0") })); };
  const usd = await usdcBalance({ rpcUrl: "https://rpc.example", token: USDC["eip155:8453"], address: "0xCB3f38582762CF22814968a789642c8717619dd9" }, f);
  assert.equal(usd, 5.61);
  assert.equal(sent.body.method, "eth_call");
  assert.deepEqual(sent.body.params[0], { to: USDC["eip155:8453"], data: "0x70a08231000000000000000000000000cb3f38582762cf22814968a789642c8717619dd9" });
  await assert.rejects(usdcBalance({ rpcUrl: "x", token: "y", address: "0x00" }, async () => new Response(JSON.stringify({ error: { message: "no" } }))));
});

test("alert: below the minimum only; posted once, again on recovery", () => {
  assert.deepEqual(usdcAlerts(2, 2), []);
  assert.deepEqual(usdcAlerts(0.5, 0), []);
  const low = usdcAlerts(1.99, 2);
  assert.equal(low.length, 1);
  assert.equal(low[0].key, "outbound-usdc-low");
  assert.match(low[0].text, /\$1\.99 < min \$2/);
  const first = decide({ keys: [] }, low, 0, 6 * 3600_000);
  assert.equal(first.post, "changed");
  assert.equal(decide(first.state, usdcAlerts(1.5, 2), 60_000, 6 * 3600_000).post, null);
  assert.equal(decide(first.state, usdcAlerts(5, 2), 120_000, 6 * 3600_000).post, "cleared");
});
