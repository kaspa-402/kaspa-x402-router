// The outbound payer's USDC: the router pays Base services from it, and nothing tops it up. When it
// runs low a caller's KAS would be collected for a Base call the router can no longer pay for, so
// the alerter says so while there is still some left.
//   OUTBOUND_MIN_USDC  alert below this many dollars (default 2; 0 = not watched)
import fs from "node:fs";
import { privateKeyToAccount } from "viem/accounts";

// Circle's USDC contracts on the networks the outbound payer can be on.
export const USDC = {
  "eip155:8453": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", // Base
  "eip155:84532": "0x036CbD53842c5426634e7929541eC2318f3dCF7e", // Base Sepolia
};

export function usdcWatch(env = process.env) {
  const minUsd = Number(env.OUTBOUND_MIN_USDC ?? "2");
  if (!(minUsd >= 0)) throw new Error("OUTBOUND_MIN_USDC must be a number ≥ 0");
  return {
    minUsd,
    token: USDC[env.EVM_NETWORK],
    rpcUrl: env.EVM_RPC_URL,
    keyFile: env.OUTBOUND_KEY || `${env.HOME}/.config/kaspa-x402-facilitator-evm.key`,
  };
}

// The payer's address, from the key file the router pays with. The key itself goes nowhere.
export const payerAddress = (keyFile) => privateKeyToAccount(fs.readFileSync(keyFile, "utf8").trim()).address;

// balanceOf(address), in dollars (USDC has 6 decimals).
export async function usdcBalance({ rpcUrl, token, address }, fetchFn = fetch) {
  const data = "0x70a08231" + address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const res = await fetchFn(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: token, data }, "latest"] }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = await res.json();
  if (typeof j.result !== "string" || !/^0x[0-9a-fA-F]+$/.test(j.result)) throw new Error("the chain did not return a balance");
  return Number(BigInt(j.result)) / 1e6;
}

export function usdcAlerts(balanceUsd, minUsd) {
  if (!(minUsd > 0) || balanceUsd >= minUsd) return [];
  return [{ key: "outbound-usdc-low", text: `🟠 outbound payer USDC low — $${balanceUsd.toFixed(2)} < min $${minUsd} (Base calls stop when it runs out; send USDC on Base to the outbound payer)` }];
}
