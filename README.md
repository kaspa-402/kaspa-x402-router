# kaspa-x402-router

**Pay on one chain, consume a service on another.** A cross-chain [x402](https://x402.org) payment router: an agent holding **USDC on Base** calls a **Kaspa-native x402 service** and gets the result — without ever holding KAS. The router collects the USDC leg and settles the KAS leg on the agent's behalf.

It is **not an asset bridge.** Nothing is locked, minted, or custodied in a pool. The router is a paying proxy that holds its own working KAS and takes a spread — no honeypot TVL.

```
  Base agent (USDC)
        │  x402 payment (gasless EIP-3009)
        ▼
  ┌─────────────────────────────┐
  │  kaspa-x402-router          │   Base side:  @x402/express + hosted x402 facilitator
  │  /call/<service>            │   Kaspa side: kx402 pays the target gateway in KAS
  └─────────────────────────────┘
        │  KAS settlement (Kaspa mainnet)
        ▼
  Kaspa x402 service  ──►  result flows back to the agent
```

## Status

**Runs on mainnet (Base and Kaspa) with real, small amounts. Experimental and not audited.** Both
directions were certified end to end with real payments in July 2026. The router limits what it pays out
per call and per day (see [Limits](#limits)), and that is the most it is built to put at risk. Do not
route value through it that you could not afford to lose. Current state and plans:
[`docs/MULTICHAIN.md`](docs/MULTICHAIN.md).

- **Corridor #1 — inbound (Base → Kaspa):** served at **[router.kaspa-402.org](https://router.kaspa-402.org)**. Buyers pay USDC on Base (via the Coinbase CDP facilitator) and get results from Kaspa mainnet services, each with an on-chain settlement receipt. It is **discoverable on [agentic.market](https://agentic.market/services/router-kaspa-402-org)** (Coinbase's x402 marketplace), so agents can find and call it automatically.
- **Corridor #2 — outbound (Kaspa → Base):** certified end-to-end. A Kaspa agent holding only KAS pays a Kaspa x402 gateway, and the router pays the target Base x402 service in USDC on its behalf — result and KAS receipt flow back. The collected KAS lands in the same payee the rebalancer sweeps, so corridor #2 income offsets corridor #1's KAS spend. See [`docs/CORRIDOR2-RUNBOOK.md`](docs/CORRIDOR2-RUNBOOK.md).

The KAS working float is recycled by an auto-rebalancer (payer↔payee loop), and health is on a dashboard panel.

## How it works

**Corridor #1 (inbound):**

- **Base side** — [`@x402/express`](https://www.npmjs.com/package/@x402/express) middleware gates `/call` behind an x402 USDC payment, verified/settled by a hosted x402 facilitator (`https://x402.org/facilitator` on testnet; Coinbase CDP on mainnet). The buyer pays gaslessly via EIP-3009 — the facilitator pays the gas. The route advertises a canonical resource URL + a [bazaar discovery extension](https://www.npmjs.com/package/@x402/extensions) so CDP catalogs it and agents can discover it.
- **Kaspa side** — on payment, the handler shells out to [`kx402`](https://www.npmjs.com/package/kx402) to pay the target Kaspa x402 gateway in KAS and returns its result. Only whitelisted Kaspa services are proxied (no arbitrary URLs).

**Corridor #2 (outbound):** a Kaspa x402 gateway collects KAS, then calls the router's secret-gated `/outbound`, which pays the target Base x402 service as a client (`src/outbound.mjs`, gasless EIP-3009). Only whitelisted Base targets are payable (no arbitrary URLs). The KAS→Base leg is priced by the collecting gateway (Base cost + margin). Full wiring in [`docs/CORRIDOR2-RUNBOOK.md`](docs/CORRIDOR2-RUNBOOK.md).

## Quickstart

```bash
npm install

# configure (see .env)
#   FACILITATOR_URL=https://x402.org/facilitator
#   EVM_ADDRESS=0x...            # receiver wallet
#   EVM_NETWORK=eip155:84532     # Base Sepolia
#   MARGIN=0.20                  # router spread over the Kaspa cost (default 0.20)
#   PRICE_SOURCES=kaspa-api,kraken,kucoin,mexc   # at least two (see Pricing)
#   LIMIT_INBOUND_CALL_USD=0.50  LIMIT_INBOUND_DAY_USD=5      # see Limits
#   LIMIT_OUTBOUND_CALL_USD=1.50 LIMIT_OUTBOUND_DAY_USD=3
#   EXTRA_ACCEPTS=eip155:137=0x...,eip155:42161=0x...   # optional: also take USDC on Polygon / Arbitrum
#   SERVICES_OFF=ask             # optional: services answered 503 with no payment asked
#   READY_BASE_URL=https://...  READY_CHECKS=ask,ghost,chat?model=fast   # alerter: notify when a service is not ready for 15 min
#   KX402=/path/to/kx402/src/kx402.mjs   KX402_CONFIG=/path/to/.env.mainnet

npm start        # router on :4402
npm test         # pricing, limits, alerts, accepted networks, rebalance plan, catalog, request log (no network; runs with a throwaway HOME, so nothing under ~/.k402 is touched)

# buyer (needs Base Sepolia USDC + a wallet key):
node src/buyer.mjs "http://localhost:4402/call/exposure?address=kaspa:..."
```

## Pricing

Per-request FX pricing. The Base price for a call is computed from the target Kaspa service's cost at the live KAS-USD rate, plus a margin:

```
price(USDC) = max(serviceUSD, 0.5 KAS × rate) × (1 + MARGIN)   # rounded up to the cent
```

The `max()` accounts for the gateways' 0.5-KAS floor, so cheap services never sell below cost. `GET /` returns the live rate, its sources and the current price table.

The rate comes from several sources (`PRICE_SOURCES`). A price is quoted only while at least two of them
have answered within `PRICE_MAX_AGE_SEC` (default 180) and agree within `PRICE_MAX_SPREAD` (default 5 %);
the highest of the agreeing sources is used. Otherwise `/call` answers 503 and nothing is charged. There
is no built-in rate.

## Limits

The router limits what it pays out, per call and per UTC day, in USD:

| Corridor | Paid out | Per call | Per day |
|---|---|---|---|
| inbound | KAS to a Kaspa gateway | `LIMIT_INBOUND_CALL_USD` (0.50) | `LIMIT_INBOUND_DAY_USD` (5) |
| outbound | USDC to a Base service | `LIMIT_OUTBOUND_CALL_USD` (1.50) | `LIMIT_OUTBOUND_DAY_USD` (3) |

Each payout is written to a ledger (`~/.k402/router-payouts.jsonl`, or `PAYOUT_LEDGER`) before it is made
and counts whether or not it succeeds. An inbound call that would pass a limit is refused before the buyer
is charged. The alerter posts at 80 % of a daily limit and at the limit.

## Outbound targets

The Base services the router will pay for are a fixed list (`src/services.mjs`). Each is checked
without paying, every 10 minutes (`TARGET_CHECK_MIN`): it must answer an unpaid request with a 402
carrying an `exact` offer on the router's network, at or under its listed price. A target that fails
the check, or whose last two paid calls failed, is off: the index page says so
(`outboundTargetStatus`) and the collecting gateway's backend refuses it before any KAS is asked.

A paid Base call that returns no result is answered `424`, never `200`, and is written to
`~/.k402/router-failed-outbound.jsonl`; the collecting gateway then records the customer's payment as
taken and not served. The test target (`src/echo-target.mjs`) is offered only while `ECHO_URL` is set.

## Roadmap

- ~~Settlement receipt (verifiable KAS-leg txid in the response)~~ ✓
- ~~FX-based pricing + configurable margin~~ ✓
- ~~Mainnet on Base (Coinbase CDP facilitator)~~ ✓ — **live at `router.kaspa-402.org`**
- ~~Self-funding: KAS auto-rebalancer (payer↔payee loop)~~ ✓
- ~~Health monitoring (dashboard panel)~~ ✓
- ~~Hardening: serialized KAS settlement, reject-before-charge, active alerting~~ ✓
- ~~Bazaar discovery — canonical resource URL + discovery extension, indexed on agentic.market~~ ✓
- ~~Corridor #2 — **outbound** (Kaspa agents paying for Base x402 services)~~ ✓ — **certified end-to-end on mainnet** (see the runbook)
- ~~Outbound price cap — refuse a Base target that would overcharge the payer~~ ✓
- ~~Refunds on a failed KAS leg~~ — **not needed**: the x402 middleware cancels the USDC settlement on a ≥400 response, so a failed call never charges the buyer (verified on mainnet). The failed-call log is an observability signal, not a refund ledger.
- Multi-UTXO payer for concurrency — deferred: needs `kx402` to expose UTXO pinning so the router can assign a distinct UTXO per concurrent call (today settlements are correctly serialized). Not needed at current volume.
- More chains — the router is the wedge into Kaspa-as-an-interop-hub

## Layout

- `src/server.mjs` — the router (corridor #1 `/call` + corridor #2 collect `/outbound`)
- `src/pricing.mjs` — KAS-USD rate from several sources + the FX price formula
- `src/limits.mjs` — payout limits per call and per day, with their ledger
- `src/catalog.mjs` — what each service is: descriptions, parameters, `/openapi.json`, `/llms.txt`, and the body of the unpaid 402 (what the call returns, input, output schema, a captured example, measured latency (the median of the operator's twenty most recent served calls to that service), the charge rule)
- `src/request-log.mjs` — one line per request to the paid routes (service, status, paid or not, how long it took); nothing about the caller, except whether a payment came from one of the operator's own addresses (`OWN_PAYERS`, a yes or no; the address is not kept)
- `src/delivery.mjs` — was the answer sent? A paid call whose buyer has disconnected is not settled (status 499, logged "client disconnected before delivery, not charged"). An answer that still fails to go out after its payment settled is logged and written to `~/.k402/router-undelivered.jsonl` (time, service, settlement transaction) for the operator's refund procedure; the alerter posts the count. The router sees its own connection only: behind a proxy, that is the proxy's.
- `src/payment-record.mjs` — the payments the router has settled or is settling, by a hash of network, asset, payer and nonce (no address kept), in `PAYMENT_RECORD_FILE` (default `~/.k402/router-payment-record.json`), kept until the authorization expires plus a day. The same payment sent again is answered 409 `payment_already_used` (charged true once the earlier request settled, "unknown" while it is still in progress or its settlement did not confirm) and never reaches the Kaspa service twice. A paid request whose payment has no authorization the record can key (another network's payload, or a missing nonce) is refused before the payment gate, 400 `payment_unrecognized`. Every settlement also goes, with payer and nonce, on the operator's private list `SETTLEMENT_FAILED_LIST` (default `~/.k402/router-settlement-failed.jsonl`, mode 0600) the moment it is asked, and leaves it when it confirms: what stays is every failed settlement and any a crash or restart cut off while settling, for an on-chain check of whether the authorization was used anyway. Entries leave the list a day after their authorization expires.
- `src/kas-payer.mjs` — the Kaspa payer: one `kx402 serve` kept open (one wallet, one node connection) and handed each payment; a kx402 without `serve` pays the old way, one process per payment. The journal gets each payment's step times.
- `src/payer-lock.mjs` — the payer wallet's lock, the same file protocol as kx402's: the rebalancer holds it from before it reads the payer's coins until its sweep is accepted, and kx402 holds it while it pays, so the router's payments, the rebalancer and a payment made by hand never spend the same coin.
- `src/accepts.mjs` — the networks payment is taken on and the receiving address on each (`EXTRA_ACCEPTS`)
- `src/rebalance.mjs`, `src/rebalance-plan.mjs` — KAS auto-rebalancer: sweeps all the payer's coins into one, leaving no change coin (`--dry` builds without submitting). Runs on a systemd timer; give its unit `TimeoutStartSec`. Needs a `kx402` checkout for the Kaspa SDK (`KX402_DIR`, default `~/kx402`)
- `src/alert.mjs` — alerting: rebalancer stale/starved, float low, router down, failed settlements, payout limits (set `ALERT_WEBHOOK`); posts on a change, every 6 hours while it lasts, and when it clears
- `src/buyer.mjs` — a test client that pays and fetches (corridor #1)
- `src/outbound.mjs` — corridor #2 outbound leg: pay a Base x402 service as a client
- `src/target-health.mjs` — whether each Base target can be bought right now (free check + paid outcomes)
- `src/echo-target.mjs` — a minimal Base x402 service used to test the outbound leg (Sepolia or, with CDP keys, mainnet); `/fail` offers and then fails
- `src/services.mjs` — whitelists: Kaspa gateways (each with its USD price) + Base targets
- `docs/CORRIDOR2-RUNBOOK.md` — deploy + certify the outbound (Kaspa → Base) corridor
- `docs/MULTICHAIN.md` — state of the live router, and the plan for more paying chains without more floats

## License

MIT. Experimental software running on mainnet with small amounts: not audited, no warranty. See [Status](#status).
