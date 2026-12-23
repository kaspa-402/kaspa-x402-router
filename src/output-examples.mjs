// Output examples for the catalogs: real answers, captured from real paid calls on 2026-12-23 and
// shortened. Never invented. Left out of every example: the model-written summary, and in the fund
// trace the two lists of counterparties (they name other people's addresses; the example keeps the
// totals). Every address an example is ABOUT is the operator's own, and no
// example names anyone else's address (the token report's deployer address is left out too). A service without an entry here
// has no captured example yet and declares none.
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
  },
  "ghost": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "ghost",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "cbcff01a2eecb66d54a0d5579868e9b9c5ec12d1bee36142a7732006c0bc0577",
      "amountKas": 4.54916004,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/cbcff01a2eecb66d54a0d5579868e9b9c5ec12d1bee36142a7732006c0bc0577"
    },
    "result": {
      "kind": "address",
      "address": "kaspa:qpz2vgvlxhmyhmt22h538pjzmvvd52nuut80y5zulgpvyerlskvvwm7n4uk5a",
      "windowTxs": 50,
      "distinctCounterparties": 27,
      "receivedKas": 109.5092,
      "sentKas": 93.3021,
      "netFlowKas": 16.2071,
      "disclaimer": "On-chain fund-flow trace from public data — best-effort over recent activity, not a full audit.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-23T00:53:09.500754+00:00"
    }
  },
  "cluster": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "cluster",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "a8e2b978e84dc6c15ef7f4841980605d92559c95ddd5c8d0b239132f80e0e642",
      "amountKas": 6.82374006,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/a8e2b978e84dc6c15ef7f4841980605d92559c95ddd5c8d0b239132f80e0e642"
    },
    "result": {
      "seed": "kaspa:qpz2vgvlxhmyhmt22h538pjzmvvd52nuut80y5zulgpvyerlskvvwm7n4uk5a",
      "entitySize": 1,
      "truncated": false,
      "totalControlledKas": 0,
      "members": [
        {
          "address": "kaspa:qpz2vgvlxhmyhmt22h538pjzmvvd52nuut80y5zulgpvyerlskvvwm7n4uk5a",
          "balanceKas": 0,
          "isSeed": true
        }
      ],
      "dataCoverage": {
        "explored": 1,
        "cap": 12,
        "txsPerAddress": 100
      },
      "disclaimer": "Entity clustering from public co-spending data — a heuristic (addresses co-spent in one tx share an owner), not proof of control.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-23T00:54:24.619285+00:00"
    }
  },
  "exposure": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "exposure",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "373adebdd5d313f21cc10b4db53ee122766c645407f414942e075435dc8225ce",
      "amountKas": 4.56685024,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/373adebdd5d313f21cc10b4db53ee122766c645407f414942e075435dc8225ce"
    },
    "result": {
      "address": "kaspa:qr0j5002l2kz9q2phmgk0p2ke2nxxelk3g9jf7yqdd5pwm26f4tyxmhw53c6e",
      "exposure": "low",
      "exposureScore": 2,
      "signals": {
        "linkedAddresses": 0,
        "linkedSample": [],
        "counterparties": 2,
        "totalTxs": 8,
        "consolidations": 0,
        "windowTxs": 8
      },
      "findings": [],
      "dataCoverage": {
        "window": "last 8 txs (co-spending links); tx count is lifetime"
      },
      "disclaimer": "OPSEC/traceability read from public on-chain data. Kaspa is a transparent ledger — all balances and flows are public.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-23T01:14:47.115854+00:00"
    }
  }
};
