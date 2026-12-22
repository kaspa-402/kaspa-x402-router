# Multichain: payable from many chains, one float

Status: **proposal**, written 2026-12-22. Nothing in it is deployed. Each step that touches the live
router or mainnet waits for the owner's go; the decisions needed are listed in §9.

Goal: a payer on as many chains as possible can buy a Kaspa x402 service through the router, and the
router keeps **one** working float (KAS) instead of one per chain.

The short version:

- **The live router is up but cannot settle a call today** (§1). That comes first.
- **Hardening is written and tested on this branch, not deployed** (§2).
- **Inbound, direct** (§3): our facilitator already settles USDC on four more mainnets. Adding them needs
  receiving addresses and no float. Worth doing for Solana; the others are cheap but carry little demand.
- **Inbound via NEAR Intents** (§4): a sound way to reach payers on other chains with the money still
  arriving as USDC on Base. The spec is six days old and has no released implementation, and it changes
  one property we rely on: the payer pays *before* the service runs. Design now, build when the upstream
  code lands.
- **Outbound** (§5): Base is where the paid services are. Nothing beyond Base is worth a float now.
- **NEAR Intents does not support Kaspa** (§4.9), so it cannot replace the KAS leg or the KAS float.

---

## 1. State of the live router (2026-12-22, about 17:30 UTC)

| What | State |
|---|---|
| `https://router.kaspa-402.org/health` | 200 `{"ok":true}`; process up since 2026-11-26 00:44 UTC, no restarts |
| `/` | quoting at KAS-USD 0.0209 (one source, `api.kaspa.org`), margin 0.20, network `eip155:8453` |
| Can it settle a call? | **No.** `kx402 pay --dry` on the cheapest service (`ask`, 1.43 KAS): `no funding UTXO covers 155575499 sompi`. A buyer gets a 502 and is not charged. |
| Rebalancer | **Hung since 2026-12-01 00:09:30 UTC** (unit `activating (start)`, PID 1006930). Its last status file, 00:06:30 that day, says `action: error`. The unit has no timeout, so the timer has not fired since. |
| Alerter | Running, and **posting to the webhook every 3 minutes since 2026-11-21** (about 479 posts a day). The text of the "stale" alert holds the minutes since the last run, so it never matches the previous run and is never held back. |

### Float balances

| Wallet | Chain | Balance | Note |
|---|---|---|---|
| KAS payer `kaspa:qqqv30as…n57mt44` | Kaspa mainnet | **87.89 KAS in 449 coins; the largest is 0.604 KAS** | 442 of the coins are about 0.195 KAS each |
| KAS payee `kaspa:qzws2a0l…jwpde4` | Kaspa mainnet | 7.72 KAS in 4 coins | where the gateways' income lands |
| USDC receiver `0xF2d9…0C20` | Base | **0.46 USDC**, 0 ETH | plain account, has never sent a transaction |
| USDC outbound payer `0xCB3f…9dd9` | Base | **0.618 USDC**, 0 ETH | unchanged since 2026-07-23 |

Why the KAS float is unusable: `kx402` pays a call from **one** coin that covers the price plus fee
(`~/kx402/src/core.mjs:817`, `selectFundingUtxo`). Each run of the rebalancer that swept the loop left a
change coin of about 0.195 KAS in the payer (`src/rebalance.mjs:68`, "leave 0.2 KAS"), and its "fewest,
largest" selection never picks those up again. After 442 sweeps, 86 KAS sits in coins too small to pay
anything. The loop as a whole holds 95.6 KAS; nothing is lost, it is fragmented.

The payer wallet is also not the router's alone: 917 payments left it between July and November, most of
them on a four-hour cadence that matches the seed bot (`kaspa-seed-bot.service`, now failed). The router's
own calls are the ones with a matching USDC receipt.

### Last successful settlement per corridor

| Corridor | Last success | Evidence |
|---|---|---|
| #1 inbound (Base USDC → KAS) | **2026-07-26 04:50 UTC**, $0.12 | receiver 0.34 → 0.46 USDC at Base block 49126047; KAS payment `47ae72de…ca037` (3.567 KAS) at 04:50:24 |
| #2 outbound (KAS → Base USDC) | **2026-07-23 02:54 UTC**, $0.01 | outbound payer 0.628 → 0.618 USDC at Base block 48992952 (the high-tier certification) |

Neither wallet's USDC balance has changed since. The router has had no paying buyer for five months.

### Failed settlements since July

- The failure log (`~/.k402/router-failed-settlements.jsonl`) holds **one** entry: 2026-07-23 02:24 UTC,
  the deliberate `failtest` call. Buyer not charged.
- What the log cannot show: it records only inbound calls that reached the handler. Outbound failures
  were written to the journal alone, and the journal for these units is not kept (`journalctl` has no
  entries). A USDC settlement that failed *after* a successful KAS leg would appear nowhere.
- Since the last payer coin above 1.5 KAS was spent (2026-11-02 19:11 UTC) every call would have failed.
  The log shows none, so none was attempted.

### What this needs (owner's go; nothing done)

1. Stop the hung rebalancer process and give the unit `TimeoutStartSec`.
2. Change the rebalancer so it leaves no change coin, sweeps small coins a batch at a time, and holds
   several funding coins (§6). Dry-run it first: the cause of the `error` on 2026-12-01 is not known,
   because no log of it survives.
3. Deploy the alerter fix from this branch (§2.3) so the webhook goes quiet.
4. Decide whether the seed bot keeps sharing the router's payer wallet.

---

## 2. Hardening (on this branch, tested, not deployed)

`npm test` runs 23 tests (`test/`), no network. The changed router was also started locally on a spare
port with the testnet configuration: it quotes, refuses when the rate is stale, refuses over a limit.

### 2.1 Pricing (`src/pricing.mjs`)

- **At least two sources.** Default: `kaspa-api`, `kraken` (KAS/USD), `kucoin`, `mexc`; `gate` is
  available. `PRICE_SOURCES` picks them; naming fewer than two stops the start.
- **Agreement.** The sources that answered within the age limit are compared with their median. Those
  within `PRICE_MAX_SPREAD` (5 %) count. At least `PRICE_MIN_SOURCES` (2, and never fewer) must count,
  or there is no rate. An outlier among three is left out; two sources that disagree give no rate.
- **Age.** A source's answer older than `PRICE_MAX_AGE_SEC` (180 s; the refresh runs every 60 s) does
  not count.
- **Which rate.** The highest of the agreeing sources: the router's cost rises with the rate, so the
  high one is the safe one to charge at.
- **No built-in rate.** `FALLBACK_RATE = 0.03` is gone. Before the first answers, and whenever the
  rule above fails, `/call` answers **503 "not quoting"** before the payment gate, and `/` shows
  `prices: null` with the reason.

### 2.2 Payout limits (`src/limits.mjs`, used in `src/server.mjs`)

| Corridor | What is paid out | Per call | Per UTC day |
|---|---|---|---|
| inbound | KAS to a Kaspa gateway, valued in USD | `LIMIT_INBOUND_CALL_USD` 0.50 | `LIMIT_INBOUND_DAY_USD` 5 |
| outbound | USDC to a Base service | `LIMIT_OUTBOUND_CALL_USD` 1.50 | `LIMIT_OUTBOUND_DAY_USD` 3 |

The defaults are proposals (§9).

- A payout is **written to a ledger before it is made** (`~/.k402/router-payouts.jsonl`) and counts
  from then on, also when it fails: a payment that failed half-way may have moved value. A payout that
  cannot be written is not made. The ledger is read back at start, so a restart keeps the day's count.
- Inbound: refused **before the buyer signs** (503) when the call would pass a limit, and checked again
  at the call's turn in the queue. Refused after payment was presented means a ≥400 answer, which
  cancels the USDC settlement: the buyer is not charged.
- Inbound, per call in KAS: `kx402` now gets `--max <sompi>`: the service's USD price at the lowest
  agreeing rate plus 10 %. A gateway that asks more is not paid.
- Outbound: refused before the Base payment. **Gap, not new:** the Kaspa caller's KAS was already
  collected by the gateway, and nothing returns it (the comment in `server.mjs` has said "refund is a
  TODO" since July). The gateway should ask the router whether it can pay *before* collecting (§7).

### 2.3 Alerts (`src/alert.mjs`, `src/alert-state.mjs`)

- New alerts: payouts at 80 % of a daily limit, and at the limit.
- An alert is now identified by a key, not by its text. A set of alerts posts **once when it changes,
  again every 6 hours while it lasts (`ALERT_REPEAT_HOURS`), and once when it clears**. This ends the
  three-minute posting described in §1.

### 2.4 README

It said "live and certified on Base mainnet" at the top and "Testnet/MVP — not audited, not for
production value" at the bottom. Both lines now say the same thing: it runs on mainnet with real, small
amounts; it is experimental and not audited; the limits bound what it can pay out.

---

## 3. Inbound, direct: more `accepts` entries

### What the facilitator settles today

Asked of the Coinbase CDP facilitator's `/supported` on 2026-12-22, with our key:

| Scheme `exact` (x402 v2) | Network |
|---|---|
| EVM mainnets | Base `eip155:8453`, Polygon `eip155:137`, Arbitrum `eip155:42161`, World Chain `eip155:480`, Monad `eip155:143` |
| Solana | mainnet `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` |
| Testnets | Base Sepolia, World Chain Sepolia, Solana devnet |

It also offers `upto` and `batch-settlement` on the same networks. Pricing per its docs: 1,000
settlements a month free, then $0.001 each. **The router registers one of these: Base.**

### Proposal

Every entry is USDC, same price, settled by the same facilitator, **after** the service has run (so a
failed call still charges nobody).

| Order | Entry | Why | Receiving address |
|---|---|---|---|
| 1 | **Solana** USDC | the only chain besides Base with real buyers (§5) | a **new Solana address** of the owner's, with its USDC token account created before the first payment |
| 2 | Polygon, Arbitrum USDC | free to add; sellers list them, buyers barely use them | the existing receiver `0xF2d9…0C20` — a plain account, so the same key controls it on every EVM chain |
| 3 | World Chain, Monad | same, less demand still | same address |

Work needed: `@x402/svm`, and the x402 packages from 2.19 to the current 2.35 (a version jump to test
on Base Sepolia and Solana devnet first). The bazaar listing stays one resource with more `accepts`.

### Consolidating the income

No float is needed on these chains: the router only *receives* there, and pays out in KAS from the one
float. USDC then sits at the receiving address on each chain. Options:

| Option | How | Cost | Catch |
|---|---|---|---|
| **A. Leave it, sweep by hand over a threshold** (recommended) | owner moves USDC to Base or to an exchange when a chain holds more than, say, $20 | gas on that chain at sweep time (a few cents of POL, ETH or SOL) | owner's manual step; the receiver key is not on the server, which is the point |
| B. Receive straight at an exchange deposit address | `payTo` = the exchange's USDC address per chain | none | exchanges set minimum deposits and may not credit cent-sized transfers; a deposit address can be retired |
| C. Automatic sweep | a hot key on the server bridges to Base (Circle CCTP or 1Click) | bridge fee | puts a key that holds income on the server; not worth it at this volume |

### What NOT to add

More *stablecoins* or native assets directly. Each would need its own pricing source and its own
conversion path. NEAR Intents (§4) covers them with USDC still arriving on Base.

---

## 4. Inbound via NEAR Intents

Source: `specs/schemes/exact/scheme_exact_nearintents.md` in `x402-foundation/x402`, as merged on
2026-12-16 (PR #3370, commit `642157b5`), and the 1Click API documentation read on 2026-12-22.

### 4.1 What it is

The payer sends a plain transfer of whatever they hold, on their own chain, to a single-use deposit
address. The NEAR Intents solver network swaps it and delivers **an exact amount of USDC on Base to our
receiver**. We then run the call as today. In the scheme's terms: transfer method `transaction-proof`
in `instrument` mode, delivery method `near-intents`, payment flow `upfront`.

Our 402 would carry, next to the direct entries, one entry per origin we offer:

```jsonc
{
  "scheme": "exact",
  "network": "eip155:42161",                  // ORIGIN: where the payer pays
  "asset": "0xaf88…5831",                     // origin asset
  "amount": "41000",                          // indicative only (a cached dry quote)
  "payTo": "x402:unresolved",                 // resolved by the quote
  "maxTimeoutSeconds": 300,
  "extra": {
    "assetTransferMethod": "transaction-proof", "bindingMode": "instrument",
    "assetDeliveryMethod": "near-intents", "paymentFlow": "upfront",
    "destination": { "network": "eip155:8453", "asset": "0x8335…2913",   // USDC on Base
                     "amount": "40000", "recipient": "<our receiver>" }  // our price, exact
  }
}
```

### 4.2 The two-round quote flow

| Step | Who | What |
|---|---|---|
| 1 | payer → router | `GET /call?service=…`, no payment |
| 2 | router → payer | 402 with the **unquoted** entries above. Static per origin; the amount is indicative. |
| 3 | payer → router | retry with a **quote payload**: `{type: "quote", refundTo, slippageTolerance?}` for one entry |
| 4 | router → facilitator `/settle` → 1Click `POST /v0/quote` (`dry: false`, `EXACT_OUTPUT`) | allocates a deposit address. No money moves. |
| 5 | router → payer | **second 402** with the **quoted** entry: `payTo` = deposit address, `amount` = what to send, `extra.refundDeadline`, `extra.operationToken` |
| 6 | payer | one transfer on their chain to the deposit address, before the refund deadline |
| 7 | payer → router | retry with the **transfer payload**: the quoted entry and the deposit `transactionId` |
| 8 | router → facilitator `/settle` → 1Click `/v0/status` | polls until `SUCCESS` (USDC delivered to us), a failure, or the settlement window ends (`settlement_pending`: the payer retries with the same payload) |
| 9 | router | only after `success: true`: pays the Kaspa gateway, returns the result and the receipt |

Rules the router must keep (all from the spec's "Resource Server Behavior"):

- **Rate-limit quote payloads** per client. Each one allocates a live deposit address at 1Click.
- Call `/settle` with **our own** unquoted entry as the requirements, never with what the payer echoed.
- Keep no table of quotes for matching. The `operationToken` (an HMAC over the deposit address, amount,
  resource and destination terms, with an expiry) is the binding, and the facilitator checks it.
- **Our price moves every minute; a quote lives for minutes, and its token for a day or more.** The
  spec's answer: keep settling under the earlier destination terms while tokens issued under them are
  alive. For us: accept an earlier quoted price if it still covers the call's cost now; see §7 for the
  case where it does not.
- We do keep a **log** of each quote (deposit address, origin, amounts, status, 1Click's signature).
  1Click's own API says the signed quote must be kept to resolve disputes.

### 4.3 The one property that changes: the payer pays first

Today a failed KAS leg costs the buyer nothing, because the USDC settles after the handler and a ≥400
answer cancels it. Under `upfront` **the USDC is already ours when the handler starts**. If the KAS leg
then fails, we hold a payer's money for a service we did not deliver, and the scheme defines no way
back (1Click refunds only what it did not deliver).

So this corridor needs, before it opens:

1. **Checks before quoting**, not after payment: rate usable, payout limits, a funding coin free in the
   payer, the gateway answering its 402. Refuse the quote payload if any fails.
2. **A retry of the KAS leg** for a paid operation, safe against paying twice (the `payment-identifier`
   extension lets a payer fetch a result they paid for and lost).
3. **A refund procedure** for what still fails: the payer's `refundTo` is on the origin chain; we hold
   USDC on Base. Either the owner refunds by hand from the receiver, or these entries deliver to a
   wallet whose key is on the server (§9, decision 9). A ledger of refunds owed, with an alert on each.

### 4.4 Who runs the facilitator

- **Nobody offers one.** The CDP facilitator's `/supported` lists no `transaction-proof` mode and no
  `near-intents` delivery. No hosted facilitator for this scheme was found.
- **There is no released code.** The x402 repository holds the spec only. The core-spec change it
  leans on (`assetDeliveryMethod`, `requirements_unresolved`; PR #4799) is still open. The one
  spec-conformant implementation is an unmerged branch on the spec author's fork
  (`IkerAlus/x402`, `feat/near-intents-ts`), EVM origins only. No x402 client implements the payer's
  side yet either, so no buyer could use the entries today.
- **Proposal: we run it ourselves, in the router's process, for our resource only**, built on the
  upstream package once it is merged and released. It needs: the 1Click key, an HMAC key for the
  tokens (kept while any token is alive), a small durable store of redeemed deposit addresses, and a
  read-only RPC endpoint per origin chain to see the deposit. It signs no transaction and holds no
  funds. It is not a public facilitator.
- Writing our own from the spec now is possible, and I advise against it: a six-day-old spec with an
  open core change, and no client to test against.

### 4.5 Origins: fewer than "any chain", for now

The scheme allows an origin only where the network's `transaction-proof` binding supports `instrument`
mode. **Today only the EVM binding exists.** So the reachable payers are those on 1Click's EVM chains
(Ethereum, Arbitrum, Optimism, Polygon, BNB, Avalanche, Gnosis and more), in any token 1Click lists
there. Solana, Bitcoin, TON and the rest become reachable when their bindings are written upstream.
1Click itself lists 235 tokens on 39 chains.

### 4.6 API keys

- 1Click answers quotes without a key, with **0.25 % added**. The scheme says a facilitator MUST serve
  only deposit addresses from authenticated calls, so a key is required in practice.
- The key is a partner JWT from `partners.near-intents.org`, sent as `X-API-Key`. The approval process
  is not documented. Using it accepts the 1Click API terms (Intents Technology Limited, BVI), which put
  KYC/AML duties for end users on the developer "as required by applicable laws". **That is a legal
  question for the owner, not a technical one.**
- It would live in `.env.mainnet` (mode 600, ignored by git), like the CDP key. Never in the repo.

### 4.7 Fees

All of it is paid by the payer on top (`EXACT_OUTPUT`): we receive the exact price.

| Fee | Amount |
|---|---|
| 1Click platform fee, with key | 0.20 %; **0.01 % on stablecoin routes** |
| Protocol fee | 0.0001 % |
| Delivery (withdrawal) to Base | about **0.0024 USDC per payment**, fixed |
| `appFees` (ours, optional) | **propose none**: our margin is in the price, and 1Click keeps half of any app fee |
| Refund fee, if a deposit is returned | fixed per chain: about 0.005 USDC on Arbitrum, about the whole deposit on Ethereum mainnet for a 5-cent payment |

Measured with unauthenticated dry quotes for delivery to Base: a 0.05 USDC payment from Arbitrum costs
the payer about 4.8 % more; 1 USDC, 0.27 %. From Solana, 1Click refuses anything under about 0.15 USDC.
**Cent-sized calls are a poor fit**: the fixed fee is a large share, and a refund can cost more than the
deposit. A floor on what we offer through this scheme (say $0.10) is a decision (§9).

### 4.8 `FAILED`, `KYT_BLOCKED` and the other endings

| 1Click status | Delivered to us? | We do | The payer's deposit |
|---|---|---|---|
| `SUCCESS` | yes, exact amount | run the call | spent; unused slippage buffer returns to `refundTo` |
| `PENDING_DEPOSIT`, `KNOWN_DEPOSIT_TX`, `PROCESSING`, `INCOMPLETE_DEPOSIT` | not yet | answer `settlement_pending`; the payer retries the same payload | in flight |
| `REFUNDED` | no | answer failed, with the status | returned to `refundTo` by 1Click, less its refund fee |
| `FAILED` | no | answer failed, with the status | **neither delivered nor refunded. Not returned automatically.** |
| `KYT_BLOCKED` | no | answer failed, with the status | **held by compliance screening. Not returned automatically.** |
| anything else | no | treat as not delivered | unknown |

- In every failure **we received nothing and paid nothing**: no KAS leaves the float. We cannot return
  the deposit, because we never had it. What we owe the payer is the evidence: the deposit address, the
  quote and its signature, and where to take them.
- `KYT_BLOCKED` is in the x402 spec but **not in 1Click's published status list**. The implementation
  must not depend on the name: only `SUCCESS` runs a call.
- 1Click's terms say a blocked transaction "may be restricted or unavailable for a period or
  indefinitely", with no duty to notify. The documented support routes are a Telegram group and a
  partner contact. There is no formal recovery process.
- 1Click screens the recipient and refund addresses **at quote time** and can refuse a quote. It cannot
  screen the payer before the deposit exists.

### 4.9 Does NEAR Intents support Kaspa itself?

**No.** The live token list (`GET /v0/tokens`, 2026-12-22) has 235 tokens on 39 chains and none is
Kaspa. "Kaspa" appears nowhere in the documentation, the changelog or the API's chain list, and no
announcement was found. New chains are requested through their Telegram group.

Consequences: a KAS holder cannot pay through NEAR Intents, and we cannot use it to buy the KAS for the
Kaspa leg. The KAS float and `kx402` stay. (Separately, x402 issue #3645 proposes native Kaspa bindings
for the `exact` scheme. That is the route to Kaspa as an x402 network in its own right.)

### 4.10 The trust statement we would publish

> **Paying from another chain.** When you choose an entry marked `near-intents`, you send your payment
> to a single-use deposit address issued by the NEAR Intents 1Click service. This is **not trustless**.
> Between your deposit and delivery, your funds are held by that service and its bridges, not by us.
> We receive USDC on Base only after 1Click reports delivery, and we run your request only then.
>
> - You pay first. If your payment is delivered and our service then fails, we retry it; if it cannot
>   be completed we refund the delivered amount in USDC on Base, by hand, within [N] days.
> - If 1Click does not deliver, it refunds your `refundTo` address, less its refund fee. On small
>   payments that fee can be most of the deposit.
> - If 1Click reports the swap as failed or blocked by its compliance screening, your deposit is held
>   by 1Click and **we cannot return it**. We will give you the deposit address and the signed quote to
>   take to them.
> - 1Click charges its own fees on top of our price. The amount in the second response is the total.
> - Use a `refundTo` address you control. Do not pay from an exchange account.
> - If you hold USDC on Base, Solana, Polygon or Arbitrum, use the direct entry instead: you sign an
>   authorization, nothing moves until the service has answered, and a failed call costs you nothing.

---

## 5. Outbound: where the paid services are

Read on 2026-12-22. The trackers count different facilitators and disagree by a factor of ten on
volume; treat the figures as orders of magnitude.

| Chain | Services listing it (agentic.market) | 30-day payments | 30-day volume | 30-day buyers | Reading |
|---|---|---|---|---|---|
| **Base** | 5,386 of 5,439 | 7.8 M (x402scan) | $1.49 M | 40,068 | the market |
| **Solana** | 1,194 | 414 K | $299 K | 1,026 | real, thin: ten buyers are about 95 % of it |
| Polygon | 822 | 1.1–3.5 M | $45–171 K a month | 207 | mostly one $0.01 loop run by its facilitator |
| Arbitrum | 771 | 1 K–65 K | not tracked | 3.2 K | listed widely, little settled |
| Monad | 125 | 13.6 M | not tracked | 3.3 K | almost all one seller |
| World, Optimism, Avalanche, BNB, Ethereum, Celo, Arc, Tempo | 12–471 | small, or single loops | — | — | no organic demand found |
| XRPL, Stellar, Algorand, TON, Sui, Cardano, Lightning… | listed by aggregators only | none verified | — | — | none |

- Of 52,336 resources in Coinbase's catalogue, **284 do not accept Base**. A service on another chain
  almost always takes Base too.
- The top sellers by payments are Base-only (23 of the top 25). The large data sellers (Exa, Nansen,
  Messari, CoinGecko, Arkham, Apify) take Base and Solana. A few dozen services are Solana-only.
- Every 402 probed used the `exact` scheme.

**Recommendation: no float beyond Base.** A Kaspa agent can reach nearly every paid x402 service
through Base already. A Solana float would add a few dozen services, at the cost of a second funded
hot wallet, a second key on the server and its own limits. Revisit if a Solana-only service is asked
for by name.

Two notes on not needing one later:

- A seller that accepts the `near-intents` scheme can be paid from Base USDC whatever chain it lives
  on. As sellers adopt it, the Base float reaches them.
- A float on demand (swap Base USDC to Solana through 1Click just before paying, about 30 seconds and
  a 0.15 USDC minimum) is possible and is still a funded wallet on Solana. Not proposed.

The outbound float itself is 0.618 USDC. It is not topped up by anything: corridor #1's income lands in
the receiver, whose key is off the server (§9, decision 9).

---

## 6. Concurrency: what `kx402` needs to expose

Today the router settles one Kaspa payment at a time (`payKaspaSerial`) because each call starts its
own `kx402` process, each process picks the largest coin (`core.mjs:817`), and two processes pick the
same one. A payment takes seconds to minutes, so that queue is the router's throughput.

What `kx402` needs, in order:

1. **Coin pinning.** `kx402 pay … --funding-outpoint <txid>:<index>`, and the same as an option of
   `payExact`. With a pin, `selectFundingUtxo` uses that coin or fails; it never falls back to another.
2. **A coin listing.** `kx402 utxos --json`: outpoint, amount, DAA score. The router builds its pool
   from this instead of opening its own node connection.
3. **What was spent and what came back.** The JSON result names the outpoint it spent and the change
   outpoint and amount it created, so the pool can hand the change out again without waiting to see it
   on chain (or deliberately wait until it is confirmed: the pool's choice).
4. **Where it failed.** A `stage` in the result or a distinct exit code: failed *before* broadcast
   (the coin is free, and the payout can be given back to the day's limit) or *after* (the coin is
   spent and the KAS has moved). Today both look the same to the router.
5. **Reserve at selection, inside one process.** The wallet already carries a `spentOutpoints` set
   (`wallet.mjs:161`), but a coin is marked only after signing (`core.mjs:546`), so two concurrent
   payments in one process can still select the same coin. Selection and marking must be one step,
   with a release on failure. With that, the router can import `kx402` as a library, keep one wallet
   and one node connection open, and drop the process per call.
6. **Unique payment identifiers.** `kx402-<time>-<time>` (`wallet.mjs`, `payExact`) can collide under
   concurrency. Use a random identifier.

What the router and rebalancer need alongside:

- A **pool** of N funding coins of a set size (say 8 × 10 KAS), one lent to each in-flight call.
- A rebalancer that **keeps N coins** instead of merging everything into one, **never touches a coin
  that is lent out** (so it runs inside the router or shares its lock), leaves no small change coin,
  and has a time limit.
- The **seed bot off this wallet**, or through the same pool.
- The payout limits (§2.2) already count per call whatever the order, so they need no change.

`kx402`'s transaction-id change (`42d0746`) is on GitHub but npm still has 0.1.1 from 2026-07-21; the
router runs from the local checkout. These changes would go out as one new version.

---

## 7. What could lose money, and the limit that bounds it

"Loss" here means value leaving the operator's wallets, or a payer's money we must make good.

| Proposal | What could lose money | Bound |
|---|---|---|
| **Today, inbound on Base** | KAS leg paid, then the USDC settlement fails after a 200 | The KAS goes to **our own gateway's payee**, so it returns to the loop; what is lost is the service given free. Per call ≤ $0.50, per day ≤ $5 (§2.2). Not detected today: add a check of the settlement result. |
| | Wrong KAS rate (one source, stale, or the old fixed 0.03) | Two agreeing fresh sources or no quote (§2.1). `kx402 --max` caps the KAS per call. |
| | A gateway raises its price | `--max` (cost + 10 %); the call fails and the buyer is not charged |
| | Float stuck or drained (as now) | No loss; an outage. Alerts, once they are no longer noise (§2.3). |
| **Today, outbound on Base** | A Base service overcharges | Price probe before paying (`outbound.mjs`), tier ceiling, per call ≤ $1.50, per day ≤ $3 |
| | The shared secret leaks; someone calls `/outbound` directly | The whole outbound float, today 0.618 USDC; with the day limit, ≤ $3 a day. The key of that wallet is on the server: keep its balance near the day limit. |
| | The Base payment fails after the gateway collected KAS | Our gain, the Kaspa caller's loss, and nothing returns it. Fix: the gateway asks the router first; a refund ledger. Owed per call ≤ the gateway's price (0.5 or 60 KAS). |
| **§3 more direct chains** | Same as inbound on Base, per chain | The same limits; they are per corridor, across all chains |
| | A chain reorganises after we delivered | One call's price. Facilitator's finality policy; Polygon is the one to watch. |
| | Income stranded in small amounts on a chain we stop serving | The balance there; sweep threshold (§3) |
| | Wrong receiving address for a chain (an exchange address, a Solana token account that does not exist) | Payments fail or are not credited. Certify each chain with one real cent payment before listing it. |
| **§4 NEAR Intents** | Delivered to us, then our KAS leg fails: **we hold a payer's money** | Per call: the price. Checks before quoting; retry; refund ledger with an alert; a floor and a ceiling on the price offered through this scheme; a daily cap on quotes. |
| | Price moved between quote and delivery; the delivered USDC no longer covers the KAS | The 20 % margin first. Beyond it: run at a loss up to `--max`, or refund. Bounded by the per-call limit and a short deposit window (5 minutes). |
| | Quote payloads used to flood 1Click with deposit addresses under our key | No money; our key could be suspended. Rate limit per client and per day. |
| | 1Click fails or blocks a deposit | Not our money and not recoverable by us. Reputation: the trust statement (§4.10) and the evidence we keep. |
| | Our token key leaks | A token alone moves nothing: redemption still needs a deposit 1Click reports delivered to us. Rotate. |
| | The facilitator's store of redeemed deposits is lost | One delivered payment could buy a second call until its token expires. Per call ≤ $0.50, per day ≤ $5; keep the store durable. |
| **§5 no new float** | — | Nothing added |
| **§6 concurrency** | Two calls spend one coin (one fails: no loss), or the rebalancer spends a lent coin (a call fails after USDC was promised: no charge) | No direct loss; failed calls. The real risk is a bug in change tracking paying a call twice: pinning, a release only on a known pre-broadcast failure, and the per-day limit. |
| | More calls in flight when something is wrong | Per day ≤ $5 whatever the concurrency |

---

## 8. Proposed order

1. Revive the float and quiet the alerter (§1). Deploy the hardening (§2).
2. Check the settlement result after each inbound call; make the outbound gateway ask before collecting.
3. Solana as a direct inbound entry (§3), certified with one cent.
4. `kx402` pinning and the coin pool (§6), when there is traffic to need it.
5. NEAR Intents (§4): apply for the 1Click key now if the terms are acceptable; build when the upstream
   implementation is released; open with a floor, a ceiling and a small daily cap.

---

## 9. Decisions needed from the owner

**The live router**

1. Go to stop the hung rebalancer and repair the float (a rebalancer change, dry-run first, then
   mainnet transactions inside our own two wallets)?
2. Does the seed bot keep using the router's payer wallet, get its own, or stay off?
3. Go to deploy the hardening of §2 (restart of the router; the alerter picks its change up by itself)?

**Hardening values**

4. Price sources: the default four (`kaspa-api`, `kraken`, `kucoin`, `mexc`)? Age 180 s, spread 5 %?
5. Limits: inbound $0.50 a call and $5 a day; outbound $1.50 a call and $3 a day?
6. Alert reminder every 6 hours?
7. README wording (§2.4): acceptable as written on this branch?

**Inbound, direct**

8. Add Solana? If yes, the owner creates the Solana receiving address and its USDC token account.
   Add Polygon and Arbitrum at the existing address `0xF2d9…0C20` (confirm you hold its key and it is
   not an exchange address)? World Chain and Monad?
9. Where income goes: stay at a receiver whose key is off the server and sweep by hand (recommended),
   or deliver some of it to the outbound payer wallet so corridor #2 funds itself?
10. Sweep threshold per chain (proposed $20), and the destination.

**NEAR Intents**

11. Are the 1Click terms acceptable (BVI counterparty, KYC/AML duties on the developer, restricted
    jurisdictions, no recovery process)? If yes, the owner applies for the partner key.
12. Wait for the upstream implementation (recommended), or write our own facilitator from the spec now?
13. Refunds when we were paid and could not deliver: by hand from the receiver, or from a wallet with a
    key on the server? Within how many days (the trust statement needs the number)?
14. Floor and ceiling for a call offered through this scheme (proposed $0.10 and $0.50), deposit window
    (proposed 300 s), daily cap on quotes.
15. Which origins to list first (proposed: USDC and USDT on Ethereum, Arbitrum, Optimism, BNB; native
    ETH), and no app fee.
16. The trust statement (§4.10): approve the text, and where it is published.

**Outbound and concurrency**

17. No float beyond Base for now: agreed?
18. Top up the outbound float (0.618 USDC), and to what level relative to its day limit?
19. `kx402` changes of §6 (pinning, listing, stages, reserve-at-selection) and a new npm version: go,
    and when?

**This branch**

20. Push `docs/multichain` and open a pull request? The repository is public.
