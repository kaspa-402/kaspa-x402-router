// Output examples for the catalogs: real answers, captured from real paid calls on 2026-12-23 and
// shortened (long lists cut, the model-written summary left out). Never invented. A service without
// an entry here has no captured example yet and declares none.
export const OUTPUT_EXAMPLES = {
  "research": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "research",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "6ca4232f155c1da0a6be0a527f250b38289157b3df5528d2fba267069b23b579",
      "amountKas": 4.54916004,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/6ca4232f155c1da0a6be0a527f250b38289157b3df5528d2fba267069b23b579"
    },
    "result": {
      "asset": {
        "standard": "KRC-20",
        "ticker": "NACHO",
        "devWallet": "kaspa:qzrsq2mfj9sf7uye3u5q7juejzlr0axk5jz9fpg4vqe76erdyvxxze84k9nk7",
        "createdAt": "2024-06-30T14:30:40.567000+00:00",
        "rank": 1
      },
      "facts": {
        "mint": {
          "state": "finished",
          "totalSupply": 287000000000,
          "totalMinted": 287000000000,
          "mintedPercent": 1,
          "preMinted": 0
        },
        "holders": {
          "count": 63297,
          "sampled": 100,
          "top1Pct": 24.89,
          "top10Pct": 34.53,
          "top50Pct": 48.83
        },
        "market": {
          "priceUsd": 0.00027999,
          "marketCapUsd": 1764923.8248,
          "volume24hUsd": 641.8832875,
          "volumeMcapPct": 0.04
        }
      },
      "flags": [
        {
          "level": "amber",
          "label": "Top 10 hold 34.53%",
          "detail": "of total supply (top-100 sample)"
        },
        {
          "level": "red",
          "label": "Single wallet holds 24.89%",
          "detail": "one holder can move the market"
        },
        {
          "level": "amber",
          "label": "Very thin volume (0.04% of mcap/24h)",
          "detail": "low liquidity, hard to exit at size"
        },
        {
          "level": "amber",
          "label": "No audit link listed",
          "detail": "no third-party audit referenced"
        }
      ],
      "assessment": {
        "riskLevel": "high"
      },
      "disclaimer": "On-chain risk analysis, not financial advice. A snapshot of on-chain facts, not a safety guarantee."
    }
  },
  "redteam": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "redteam",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "e407f1435b854c9047633902af6e607e36319a7c5f37fd7d64833c0408ce9038",
      "amountKas": 9.09832009,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/e407f1435b854c9047633902af6e607e36319a7c5f37fd7d64833c0408ce9038"
    },
    "result": {
      "input": {
        "mode": "hex",
        "bytes": 1
      },
      "opcodeProfile": {
        "scriptBytes": 1,
        "totalOps": 1,
        "outputInspection": false,
        "dynamicCovid": false,
        "daaGate": false,
        "sigOps": [],
        "const32Count": 0
      },
      "findings": [
        {
          "severity": "high",
          "category": "state-integrity",
          "title": "No output-inspection opcodes present",
          "detail": "The script never reads emitted outputs (OpCovOutputIdx/Count, OpTxOutputAmount/Spk, OpOutputCovenantId). If this covenant emits any continuation/state output, those outputs are UNVALIDATED — a spender could redirect value or corrupt state. Confirm the covenant is terminal (emits no covenant outputs); otherwise validate outputs by index + template."
        },
        {
          "severity": "info",
          "category": "authorization",
          "title": "No signature-check opcode",
          "detail": "Spend authorization is pure covenant logic (no key/signature). Confirm this is intended — anyone satisfying the script can spend."
        }
      ],
      "counts": {
        "high": 1,
        "medium": 0,
        "info": 1
      },
      "reviewPosture": "high-severity footguns present — review before deploy",
      "disclaimer": "Heuristic static LINTER, not an audit. Flags known Kaspa covenant footguns for review; a clean scan is not a proof of safety, and a flag is not a proof of vulnerability. No exploit paths are produced."
    }
  }
};
