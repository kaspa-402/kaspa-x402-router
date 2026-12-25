// Output examples for the catalogs: real answers, captured from real paid calls. Never invented.
// The script review is from 2026-12-23; the three address reports are from 2026-12-25 and are about
// a throwaway wallet made for these examples (four new addresses that paid each other a few KAS), so
// no example is about, or names, anybody's working wallet. The only thing left out of an answer is
// its written summary. A service without an entry here has no captured example and declares none.
// No example is a risk report on anyone else's asset: the token report gets an example only for a
// token of the operator's own (none yet).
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
      "txid": "a015047c91917f39b196989b06056c3b60b1c4029d0ec4fff2f1cd6a5adad795",
      "amountKas": 4.11445424,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/a015047c91917f39b196989b06056c3b60b1c4029d0ec4fff2f1cd6a5adad795"
    },
    "result": {
      "kind": "address",
      "address": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "windowTxs": 3,
      "topSources": [
        {
          "address": "kaspa:qzwg2chk6d03plrh6dtn4l4tmelrjm3aah3f40vzaqzdsv7d3eu9zsynlhj7m",
          "amountKas": 2.5
        },
        {
          "address": "kaspa:qq4dy8aj7m5ck0ll36lph9mlaseaw4vq5y0emgwsumhpk2vrtrhjg0tuxx3n2",
          "amountKas": 0.4986
        }
      ],
      "topDestinations": [
        {
          "address": "kaspa:qrdwc5vrqtmus732cl45u4d22wuvrdjswc938ltpmhc0l7sapgpqsfv96gh0a",
          "amountKas": 0.5
        }
      ],
      "distinctCounterparties": 3,
      "counterpartyDefinition": "A counterparty is another address that sent KAS to this address or received KAS from it in the scanned transactions, counted per transaction by what each address ended up with. An address that funded a transaction together with this one and so passed value to it is a counterparty too, as well as a linked address.",
      "receivedKas": 2.9986,
      "sentKas": 0.5,
      "feesKas": 0.00378822,
      "netFlowKas": 2.4986,
      "method": "Per transaction, what the address ended up with (its outputs minus its inputs, fee aside): its own change is not a payment, and a source is credited with what it sent here, not the size of its coin. Where several addresses fund one transaction, amounts are split in proportion to what each put in.",
      "disclaimer": "On-chain fund-flow trace from public data — best-effort over recent activity, not a full audit.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-25T20:06:28.797295+00:00"
    }
  },
  "cluster": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "cluster",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "6818407ad612100494559325902b0f8a41621c4dbfc5d8d6e7c0482c11c4c8b2",
      "amountKas": 6.17168136,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/6818407ad612100494559325902b0f8a41621c4dbfc5d8d6e7c0482c11c4c8b2"
    },
    "result": {
      "seed": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "entitySize": 2,
      "truncated": false,
      "totalHeldKas": 3.29,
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
      "disclaimer": "Clustering from public data: addresses whose coins were spent together in one transaction are likely controlled by the same owner. Spending together is evidence, not proof: it can be wrong where several parties fund one transaction, as covenant and relayed transactions do.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-25T20:06:40.319241+00:00"
    }
  },
  "exposure": {
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "exposure",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "967536a6f909f17039467924ea82a672130192a58127425960541ceea9229658",
      "amountKas": 4.11445424,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/967536a6f909f17039467924ea82a672130192a58127425960541ceea9229658"
    },
    "result": {
      "address": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "exposure": "low",
      "exposureScore": 15,
      "signals": {
        "linkedAddresses": 1,
        "linkedSample": [
          "kaspa:qq4dy8aj7m5ck0ll36lph9mlaseaw4vq5y0emgwsumhpk2vrtrhjg0tuxx3n2"
        ],
        "counterparties": 3,
        "counterpartyDefinition": "A counterparty is another address that sent KAS to this address or received KAS from it in the scanned transactions, counted per transaction by what each address ended up with. An address that funded a transaction together with this one and so passed value to it is a counterparty too, as well as a linked address.",
        "totalTxs": 3,
        "consolidations": 0,
        "windowTxs": 3
      },
      "findings": [
        {
          "level": "amber",
          "label": "1 address(es) linked via co-spending",
          "detail": "likely controlled by the same owner: their coins were spent together in one transaction, so an observer can tie them together. Spending together is evidence, not proof: it can be wrong where several parties fund one transaction, as covenant and relayed transactions do."
        }
      ],
      "dataCoverage": {
        "window": "last 3 txs (links and counterparties); tx count is lifetime"
      },
      "disclaimer": "OPSEC/traceability read from public on-chain data. Kaspa is a transparent ledger — all balances and flows are public.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-25T20:06:10.278688+00:00"
    }
  }
};
