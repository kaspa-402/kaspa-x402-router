// Output examples for the catalogs: real answers, captured from real paid calls. Never invented.
// The script review and the three address reports are from 2026-12-27; the address reports are about
// a throwaway wallet made for these examples (four new addresses that paid each other a few KAS), so
// no example is about, or names, anybody's working wallet. The only thing left out of an answer is
// its written summary. A service without an entry here has no captured example and declares none.
// No example is a risk report on anyone else's asset: the token report gets an example only for a
// token of the operator's own (none yet).
export const OUTPUT_EXAMPLES = {
  "redteam": {
    "schemaVersion": "1",
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "redteam",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "6d50b6fb3c555b765a3e3ae562737619c28414e14c43902bc68f49d97c8a4cd3",
      "amountKas": 8.28656946,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/6d50b6fb3c555b765a3e3ae562737619c28414e14c43902bc68f49d97c8a4cd3"
    },
    "result": {
      "schemaVersion": "1",
      "input": {
        "mode": "hex",
        "bytes": 1,
        "sha256": "4ae81572f06e1b88fd5ced7a1a000945432e83e1551e6f721ee9c00b8cc33260"
      },
      "compiled": null,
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
      "disclaimer": "Heuristic static LINTER, not an audit. Flags known Kaspa covenant footguns for review; a clean scan is not a proof of safety, and a flag is not a proof of vulnerability. No exploit paths are produced.",
      "source": "covenant-redteam",
      "generatedAt": "2026-12-27T03:21:46Z"
    }
  },
  "ghost": {
    "schemaVersion": "1",
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "ghost",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "c14e582f130c3549033e8e5e38d6d5476edad5155eb56b0477304abb8876bd13",
      "amountKas": 4.15405565,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/c14e582f130c3549033e8e5e38d6d5476edad5155eb56b0477304abb8876bd13"
    },
    "result": {
      "kind": "address",
      "address": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "windowTxs": 3,
      "readAt": {
        "daaScore": 629202825,
        "blockTime": "2026-12-27T03:08:55.478000+00:00",
        "timestamp": "2026-12-27T03:11:09.178213+00:00"
      },
      "topSources": [
        {
          "address": "kaspa:qzwg2chk6d03plrh6dtn4l4tmelrjm3aah3f40vzaqzdsv7d3eu9zsynlhj7m",
          "amountKas": 2.5,
          "txids": [
            "9be92a8311e3dd7c2c8dfa737a9d82442500d33924d0ba0b87af266b0bd7489f"
          ],
          "txCount": 1
        },
        {
          "address": "kaspa:qq4dy8aj7m5ck0ll36lph9mlaseaw4vq5y0emgwsumhpk2vrtrhjg0tuxx3n2",
          "amountKas": 0.4986,
          "txids": [
            "120c57e890a84bf3b61039cce1c149b17aaa0641843186b69dc4f5aa3662f957"
          ],
          "txCount": 1
        }
      ],
      "topDestinations": [
        {
          "address": "kaspa:qrdwc5vrqtmus732cl45u4d22wuvrdjswc938ltpmhc0l7sapgpqsfv96gh0a",
          "amountKas": 0.5,
          "txids": [
            "f7b802d15037c462782ac6246529e37b3ab297404deda166e0114ab2e00e5a87"
          ],
          "txCount": 1
        }
      ],
      "distinctCounterparties": 3,
      "counterpartyDefinition": "A counterparty is another address that sent KAS to this address or received KAS from it in the scanned transactions, counted per transaction by what each address ended up with. An address that funded a transaction together with this one and so passed value to it is a counterparty too, as well as a linked address.",
      "receivedKas": 2.9986,
      "sentKas": 0.5,
      "feesKas": 0.00378822,
      "netFlowKas": 2.4986,
      "method": "Per transaction, what the address ended up with (its outputs minus its inputs, fee aside): its own change is not a payment, and a source is credited with what it sent here, not the size of its coin. Where several addresses fund one transaction, amounts are split in proportion to what each put in.",
      "schemaVersion": "1",
      "disclaimer": "On-chain fund-flow trace from public data — best-effort over recent activity, not a full audit.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-27T03:11:09.526048+00:00"
    }
  },
  "cluster": {
    "schemaVersion": "1",
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "cluster",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "9a9d6bdcb2d0a3accd0e0a56671834e4d3a8dbbf496a97aafc8706699a71a331",
      "amountKas": 6.23108347,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/9a9d6bdcb2d0a3accd0e0a56671834e4d3a8dbbf496a97aafc8706699a71a331"
    },
    "result": {
      "schemaVersion": "1",
      "seed": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "readAt": {
        "daaScore": 629202559,
        "blockTime": "2026-12-27T03:08:24.477000+00:00",
        "timestamp": "2026-12-27T03:10:43.402857+00:00"
      },
      "entitySize": 2,
      "entityBasis": "A grouping by evidence, not a statement of ownership and not proof. An address is listed because its coins were spent in one transaction together with a member already listed (linkedBy names that member and the transactions); 'entity' is the name of the group so formed. It can be wrong where several parties fund one transaction, as covenant and relayed transactions do.",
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
          "isSeed": false,
          "linkedBy": {
            "member": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
            "txids": [
              "120c57e890a84bf3b61039cce1c149b17aaa0641843186b69dc4f5aa3662f957"
            ],
            "txCount": 1
          }
        }
      ],
      "dataCoverage": {
        "explored": 2,
        "cap": 12,
        "txsPerAddress": 100
      },
      "disclaimer": "Clustering from public data: addresses whose coins were spent together in one transaction are likely controlled by the same owner. Spending together is evidence, not proof: it can be wrong where several parties fund one transaction, as covenant and relayed transactions do.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-27T03:10:44.712752+00:00"
    }
  },
  "exposure": {
    "schemaVersion": "1",
    "ok": true,
    "via": "kaspa-x402-router",
    "service": "exposure",
    "kaspaSettlement": {
      "network": "kaspa:mainnet",
      "txid": "58a61c78f1a49d8336df89a2b784a1ebdc69f268dcaff8d71df1d3d0ea4c79ee",
      "amountKas": 4.15405565,
      "finality": "accepted",
      "explorer": "https://explorer.kaspa.org/txs/58a61c78f1a49d8336df89a2b784a1ebdc69f268dcaff8d71df1d3d0ea4c79ee"
    },
    "result": {
      "schemaVersion": "1",
      "address": "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77",
      "readAt": {
        "daaScore": 629202414,
        "blockTime": "2026-12-27T03:08:14.286000+00:00",
        "timestamp": "2026-12-27T03:10:29.261568+00:00"
      },
      "exposure": "low",
      "exposureScore": 15,
      "exposureBasis": "A judgement, not a measurement and not proof. The score adds 12 per address linked by coins spent together (evidence of one owner, not proof), 1 per counterparty up to 40, 8 or 20 for a lifetime of 50 or 500 transactions on the address, and 5 per consolidation, capped at 100; 25 and above reads moderate, 55 and above high. It is computed from the transactions cited in signals and findings, read at readAt.",
      "signals": {
        "linkedAddresses": 1,
        "linkedSample": [
          "kaspa:qq4dy8aj7m5ck0ll36lph9mlaseaw4vq5y0emgwsumhpk2vrtrhjg0tuxx3n2"
        ],
        "linkedEvidence": [
          {
            "address": "kaspa:qq4dy8aj7m5ck0ll36lph9mlaseaw4vq5y0emgwsumhpk2vrtrhjg0tuxx3n2",
            "txids": [
              "120c57e890a84bf3b61039cce1c149b17aaa0641843186b69dc4f5aa3662f957"
            ],
            "txCount": 1
          }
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
          "detail": "likely controlled by the same owner: their coins were spent together in one transaction, so an observer can tie them together. Spending together is evidence, not proof: it can be wrong where several parties fund one transaction, as covenant and relayed transactions do.",
          "evidence": [
            "120c57e890a84bf3b61039cce1c149b17aaa0641843186b69dc4f5aa3662f957"
          ]
        }
      ],
      "dataCoverage": {
        "window": "last 3 txs (links and counterparties); tx count is lifetime"
      },
      "disclaimer": "OPSEC/traceability read from public on-chain data. Kaspa is a transparent ledger — all balances and flows are public.",
      "source": "api.kaspa.org",
      "generatedAt": "2026-12-27T03:10:29.857459+00:00"
    }
  }
};
