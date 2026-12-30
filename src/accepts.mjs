// Which networks the router takes payment on, and the address that receives on each. The main one
// is EVM_NETWORK / EVM_ADDRESS (Base). EXTRA_ACCEPTS adds others as `network=address` pairs:
//   EXTRA_ACCEPTS=eip155:137=0xabc…,eip155:42161=0xabc…
// Only networks listed here can be added: each is one the facilitator settles and for which the
// x402 EVM package knows the USDC contract. Receiving needs no balance and no key on the server.
import { isAddress } from "viem";

export const EXTRA_NETWORKS = { "eip155:137": "Polygon", "eip155:42161": "Arbitrum" };
export const NETWORK_NAMES = { "eip155:8453": "Base", "eip155:84532": "Base Sepolia", ...EXTRA_NETWORKS };

// → [{ network, payTo }], the main network first. Throws on anything it does not recognise: a
// mistyped receiving address would send buyers' money somewhere else.
export function acceptsFromEnv(env = process.env) {
  const out = [{ network: env.EVM_NETWORK, payTo: env.EVM_ADDRESS }];
  for (const pair of (env.EXTRA_ACCEPTS || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const at = pair.lastIndexOf("=");
    const network = pair.slice(0, at), payTo = pair.slice(at + 1);
    if (at < 0 || !EXTRA_NETWORKS[network]) throw new Error(`EXTRA_ACCEPTS: '${pair}' is not <network>=<address> with a network of: ${Object.keys(EXTRA_NETWORKS).join(", ")}`);
    if (!isAddress(payTo, { strict: true })) throw new Error(`EXTRA_ACCEPTS: '${payTo}' is not a checksummed address`);
    if (out.some((a) => a.network === network)) throw new Error(`EXTRA_ACCEPTS: ${network} is listed twice`);
    out.push({ network, payTo });
  }
  return out;
}

export const networkName = (network) => NETWORK_NAMES[network] || network;

// The networks a buyer can pay on, in words: "Base", "Base or Polygon", "Base, Polygon or Arbitrum".
export const payOnText = (accepts) => accepts.map((a) => networkName(a.network)).join(", ").replace(/, ([^,]*)$/, " or $1");
