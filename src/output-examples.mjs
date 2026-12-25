// Output examples for the catalogs: real answers, captured from real paid calls and shortened. Never
// invented. The script review is from 2026-12-23; the three address reports are from 2026-12-25 and
// are about a throwaway wallet made for these examples (four new addresses that paid each other a
// few KAS), so no example is about, or names, anybody's working wallet. Left out of every example:
// the written summary; in the fund trace the two lists of counterparties; in the traceability report
// the one-line comment on the linked address. A service without an entry here has no captured example
// and declares none. No example is a risk report on anyone else's asset: the token report gets an
// example only for a token of the operator's own (none yet).
export const OUTPUT_EXAMPLES = {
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
      "txid": "3f319012cc93224b3ab97362494428673fd8b4025268409e97602dd945c9e21b",
      "amountKas": 4.11158344,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/3f319012cc93224b3ab97362494428673fd8b4025268409e97602dd945c9e21b"
    },
    "result": {
      "kind": "address",
      "address": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "windowTxs": 3,
      "distinctCounterparties": 2,
      "receivedKas": 2.5,
      "sentKas": 1.2,
      "netFlowKas": 1.3,
      "disclaimer": "On-chain fund-flow trace from public data — best-effort over recent activity, not a full audit.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-25T19:29:09.852098+00:00"
    }
  },
  "cluster": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "cluster",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "dfe797e4289f6d39abcdfec667265ebe256175c654813499f987a258f92dac61",
      "amountKas": 6.16737516,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/dfe797e4289f6d39abcdfec667265ebe256175c654813499f987a258f92dac61"
    },
    "result": {
      "seed": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "entitySize": 2,
      "truncated": false,
      "totalControlledKas": 3.29,
      "members": [
        {
          "address": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
          "balanceKas": 2.49,
          "isSeed": true
        },
        {
          "address": "kaspa:qq4dy8aj7m5ck0ll36lph9mlaseaw4vq5y0emgwsumhpk2vrtrhjg0tuxx3n2",
          "balanceKas": 0.8,
          "isSeed": false
        }
      ],
      "dataCoverage": {
        "explored": 2,
        "cap": 12,
        "txsPerAddress": 100
      },
      "disclaimer": "Entity clustering from public co-spending data — a heuristic (addresses co-spent in one tx share an owner), not proof of control.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-25T19:28:42.700695+00:00"
    }
  },
  "exposure": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "exposure",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "f39b5e7f6fc88c483f36c2c2a0f1c2b9d926a9735f913b93af4dff3150a6cc5b",
      "amountKas": 4.11158344,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/f39b5e7f6fc88c483f36c2c2a0f1c2b9d926a9735f913b93af4dff3150a6cc5b"
    },
    "result": {
      "address": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "exposure": "low",
      "exposureScore": 14,
      "signals": {
        "linkedAddresses": 1,
        "linkedSample": [
          "kaspa:qq4dy8aj7m5ck0ll36lph9mlaseaw4vq5y0emgwsumhpk2vrtrhjg0tuxx3n2"
        ],
        "counterparties": 2,
        "totalTxs": 3,
        "consolidations": 0,
        "windowTxs": 3
      },
      "findings": [
        {
          "level": "amber",
          "label": "1 address(es) linked via co-spending"
        }
      ],
      "dataCoverage": {
        "window": "last 3 txs (co-spending links); tx count is lifetime"
      },
      "disclaimer": "OPSEC/traceability read from public on-chain data. Kaspa is a transparent ledger — all balances and flows are public.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-25T19:28:14.769987+00:00"
    }
  }
};
