import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_STABLECOINS } from "@x402/evm";
import { acceptsFromEnv, networkName, payOnText, EXTRA_NETWORKS } from "../src/accepts.mjs";

const BASE = { EVM_NETWORK: "eip155:8453", EVM_ADDRESS: "0xF2d9c81a5D1667b7195F8726Ed8BecbA666C0C20" };
const OTHER = "0x338b4862E4A084423e5Ab8BF3D3a1C817092eF43";

test("without EXTRA_ACCEPTS only the main network is accepted", () => {
  assert.deepEqual(acceptsFromEnv(BASE), [{ network: "eip155:8453", payTo: BASE.EVM_ADDRESS }]);
  assert.deepEqual(acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: " " }), [{ network: "eip155:8453", payTo: BASE.EVM_ADDRESS }]);
});

test("extra networks follow the main one, each with its own receiver", () => {
  const got = acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `eip155:137=${OTHER}, eip155:42161=${OTHER}` });
  assert.deepEqual(got, [
    { network: "eip155:8453", payTo: BASE.EVM_ADDRESS },
    { network: "eip155:137", payTo: OTHER },
    { network: "eip155:42161", payTo: OTHER },
  ]);
});

test("a network that is not on the list is refused", () => {
  assert.throws(() => acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `eip155:1=${OTHER}` }), /is not <network>=<address>/);
  assert.throws(() => acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp=${OTHER}` }), /is not <network>=<address>/);
  assert.throws(() => acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: "eip155:137" }), /is not <network>=<address>/);
});

test("a receiving address with a wrong character or wrong case is refused", () => {
  assert.throws(() => acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `eip155:137=${OTHER.slice(0, -1)}4` }), /not a checksummed address/);
  assert.throws(() => acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `eip155:137=${OTHER.toLowerCase().replace("0x338b", "0x338B")}` }), /not a checksummed address/);
  assert.throws(() => acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: "eip155:137=" }), /not a checksummed address/);
});

test("a network listed twice, or the main network again, is refused", () => {
  assert.throws(() => acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `eip155:137=${OTHER},eip155:137=${OTHER}` }), /listed twice/);
  assert.throws(() => acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `eip155:8453=${OTHER}` }), /is not <network>=<address>/);
});

test("network names", () => {
  assert.equal(networkName("eip155:137"), "Polygon");
  assert.equal(networkName("eip155:42161"), "Arbitrum");
  assert.equal(networkName("eip155:8453"), "Base");
  assert.equal(networkName("eip155:999"), "eip155:999");
});

test("what the router says buyers can pay on", () => {
  assert.equal(payOnText(acceptsFromEnv(BASE)), "Base");
  assert.equal(payOnText(acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `eip155:137=${OTHER}` })), "Base or Polygon");
  assert.equal(payOnText(acceptsFromEnv({ ...BASE, EXTRA_ACCEPTS: `eip155:137=${OTHER},eip155:42161=${OTHER}` })), "Base, Polygon or Arbitrum");
});

// The 402 offers whatever USDC contract and signing domain the installed x402 package holds for a network. Hold
// those to Circle's native USDC, so that a package update cannot quietly change where or how buyers pay.
test("each extra network is Circle's native USDC in the installed x402 package", () => {
  const circle = {
    "eip155:137": "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    "eip155:42161": "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  };
  assert.deepEqual(Object.keys(EXTRA_NETWORKS).sort(), Object.keys(circle).sort());
  for (const [network, address] of Object.entries(circle)) {
    assert.deepEqual(DEFAULT_STABLECOINS[network], { address, name: "USD Coin", version: "2", decimals: 6 }, network);
  }
});
