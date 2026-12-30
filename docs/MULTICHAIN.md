# Multichain: payable from many chains, one float

Status: written 2026-12-22 as a proposal; the owner's decisions of the same day are recorded in §9.
**Done on mainnet so far:** the hung rebalancer stopped and the KAS float repaired (§1.1). **Not yet
deployed:** everything in §2 and §3 (the router restart waits for the owner's word).

Goal: a payer on as many chains as possible can buy a Kaspa x402 service through the router, and the
router keeps **one** working float (KAS) instead of one per chain.

The short version:

- **The live router was up but could not settle a call** (§1). The float is repaired (§1.1).
- **It is listed nowhere a buyer would look**, which is the first reason it has had no paying traffic
  since July (§10).
- **Hardening is written and tested on this branch, not deployed** (§2).
- **Inbound, direct** (§3): our facilitator already settles USDC on four more mainnets. Decided:
  Polygon and Arbitrum are added, at a receiving address of the owner's; Solana and the rest are not,
  for now.
- **Inbound via NEAR Intents** (§4): **parked.** The design stays here; nothing is applied for or built.
- **Outbound** (§5): Base is where the paid services are. No float beyond Base.
- **NEAR Intents does not support Kaspa** (§4.9), so it cannot replace the KAS leg or the KAS float.
- **`kx402` can now fund a payment from several coins** (§6), on a local branch, not published.

---

## 1. State of the live router (2026-12-22, about 17:30 UTC)

| What | State |
|---|---|
| `https://router.kaspa-402.org/health` | 200 `{"ok":true}`; process up since 2026-11-26 00:44 UTC, no restarts |
| `/` | quoting at KAS-USD 0.0209 (one source, `api.kaspa.org`), margin 0.20, network `eip155:8453` |
| Can it settle a call? | **No.** `kx402 pay --dry` on the cheapest service (`ask`, 1.43 KAS): `no funding UTXO covers 155575499 sompi`. A buyer gets a 502 and is not charged. |
| Rebalancer | **Hung since 2026-12-01 00:09:30 UTC** (unit `activating (start)`). Its last status file, 00:06:30 that day, says `action: error`. The unit has no timeout, so the timer has not fired since. |
| Alerter | Running, and **posting to the webhook every 3 minutes since 2026-11-21** (about 479 posts a day). The text of the "stale" alert holds the minutes since the last run, so it never matches the previous run and is never held back. |

### Float balances

| Wallet | Chain | Balance | Note |
|---|---|---|---|
| KAS payer `kaspa:qqqv30as…n57mt44` | Kaspa mainnet | **87.89 KAS in 449 coins; the largest is 0.604 KAS** | 442 of the coins are about 0.195 KAS each |
| KAS payee `kaspa:qzws2a0l…jwpde4` | Kaspa mainnet | 7.72 KAS in 4 coins | where the gateways' income lands |
| USDC receiver `0xF2d9…0C20` | Base | **0.46 USDC**, 0 ETH | plain account, has never sent a transaction |
| USDC outbound payer `0xCB3f…9dd9` | Base | **0.618 USDC**, 0 ETH | unchanged since 2026-07-23 |

Why the KAS float is unusable: `kx402` pays a call from **one** coin that covers the price plus fee
(`selectFundingUtxo` in `kx402`'s `src/core.mjs`). Each run of the rebalancer that swept the loop left a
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

### 1.1 Repair, 2026-12-22 23:00–23:20 UTC (owner's go)

| Step | Result |
|---|---|
| Rebalancer timer and hung unit stopped | done; the timer **stays stopped** until this branch is deployed, because the unit runs the old script |
| Cause of the hang | found: the first resolver in the script's list hands out a node that accepts the connection and never answers, and the SDK's own connect timeout does not fire for it. The old script always took the first resolver's node. |
| Rebalancer rewritten (`src/rebalance.mjs`, `src/rebalance-plan.mjs`) | sweeps **all** the payer's coins into one, so no change coin is left; sweeps again whenever the payer holds more than 20 coins (`MAX_PAYER_COINS`); takes the payee's coins only when the payer alone is short; tries the next node when one does not answer; gives up after 120 s; `--dry` builds and prints without submitting |
| Unit | `TimeoutStartSec=180` added to `kaspa-x402-rebalance.service` |
| Dry run | 7 transactions, 449 coins in, one coin out. (Two earlier dry runs failed on the SDK's sweep arguments; nothing had been submitted.) |
| Real run, 23:15 UTC | the same 7 transactions, final `8602be12741ef9082befc6af400e1efd1bf18f323a3b404c8aabb69f3d6bd430`. **Payer: one coin of 87.377 KAS.** Fees 0.515 KAS: mainnet's minimum is now 100 sompi per gram of mass. |
| Check | a second run reports `healthy`; the live `kx402` builds the dearest call (`redteam`, 8.9 KAS) in a dry run |

Still open on the live router: the alerter keeps posting every three minutes, and the router quotes
from one price source, until §2 is deployed.

---

## 2. Hardening (on this branch, tested, not deployed)

`npm test` runs 35 tests (`test/`), no network. The changed router was also started locally on a spare
port: with the testnet configuration it quotes, refuses when the rate is stale and refuses over a limit;
with the mainnet facilitator it offers Base, Polygon and Arbitrum (§3). No payment was made in either.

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

The defaults were approved on 2026-12-22 (§9).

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

### Decided (2026-12-22)

Every entry is USDC, same price, settled by the same facilitator, **after** the service has run (so a
failed call still charges nobody).

| Entry | Decision | Receiving address |
|---|---|---|
| Base USDC | stays | `0xF2d9c81a5D1667b7195F8726Ed8BecbA666C0C20` |
| **Polygon, Arbitrum USDC** | **add** | `0x338b4862E4A084423e5Ab8BF3D3a1C817092eF43`, given by the owner. On Arbitrum and Base it is a plain account that has never sent a transaction; Polygon could not be read from here (public endpoints refused). |
| Solana USDC | not now | would need a new Solana address and its USDC token account, `@x402/svm`, and the x402 packages from 2.19 to 2.35 |
| World Chain, Monad | not now | — |

How it is switched on (`src/accepts.mjs`): `EXTRA_ACCEPTS=eip155:137=<address>,eip155:42161=<address>`
in the router's environment. Without it the router offers Base alone, as today. A network not on the
module's list, or an address that fails its checksum, stops the start. The installed x402 packages
(2.19) already know native USDC on both chains; no upgrade is needed. The bazaar listing stays one
resource with three `accepts`.

Started locally against the mainnet facilitator, the 402 offers:

| Network | USDC contract | Pay to |
|---|---|---|
| `eip155:8453` | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | `0xF2d9…0C20` |
| `eip155:137` | `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359` | `0x338b…eF43` |
| `eip155:42161` | `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` | `0x338b…eF43` |

**Before either chain is announced:** one real cent-sized payment on each, and the owner sees it arrive
at `0x338b…eF43` in his own wallet. That is the only proof the address is one he controls on that chain.

### Consolidating the income

No float is needed on these chains: the router only *receives* there, and pays out in KAS from the one
float. USDC then sits at the receiving address on each chain. Options:

| Option | How | Cost | Catch |
|---|---|---|---|
| **A. Leave it, sweep by hand over a threshold** (**decided**: $20 a chain, to the owner's wallet) | owner moves USDC to Base or to an exchange when a chain holds more than, say, $20 | gas on that chain at sweep time (a few cents of POL, ETH or SOL) | owner's manual step; the receiver key is not on the server, which is the point |
| B. Receive straight at an exchange deposit address | `payTo` = the exchange's USDC address per chain | none | exchanges set minimum deposits and may not credit cent-sized transfers; a deposit address can be retired |
| C. Automatic sweep | a hot key on the server bridges to Base (Circle CCTP or 1Click) | bridge fee | puts a key that holds income on the server; not worth it at this volume |

### What NOT to add

More *stablecoins* or native assets directly. Each would need its own pricing source and its own
conversion path. NEAR Intents (§4) covers them with USDC still arriving on Base.

---

## 4. Inbound via NEAR Intents

> **Parked (owner, 2026-12-22).** This section is kept as the design. Nothing is applied for and
> nothing is built. Revisit when upstream releases an implementation. Before any build, two things need
> legal review: the duty to refund a payer who paid before a service we then could not deliver, and the
> 1Click terms.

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

### 6.0 Done now (owner's go, 2026-12-22): local branch `feat/multi-coin-funding` of `kx402`, three commits, not pushed, not published

| Change | Detail |
|---|---|
| **A payment funded from several coins** | one coin when one covers it, as before; otherwise the largest coins first, up to 50 (`src/funding.mjs`). The fragmented wallet of §1 could have paid every service this way. |
| **Fee** | still 0.02 KAS up to 13 coins; above that it follows the transaction's mass at the network minimum plus 10 % (about 0.068 KAS at 50 coins). A transaction whose fee would be under the SDK's minimum is not handed out. |
| **Spent and change outpoints in the result** | `spent` and `change`, each a list of `{ txid, index, amount }`, in the `--json` result, in `--dry`, and from `payExact` (item 3 below) |
| **No hang on a dead node** | each connection attempt has a hard timeout and the next resolved node is tried, up to four. Not asked for; it is the fault that hung the rebalancer (§1.1), and several `kx402` calls made here hung on it too. |

Evidence: 12 unit tests; build-only dry runs against the wallet while it was still in 449 coins (6 coins
for `ask`, mass 8,022; 44 coins for `redteam`, mass 53,014, fee above the minimum). **Not yet proven: a
multi-coin payment that was broadcast and accepted by a gateway.** The wallet is one coin again, so that
needs a test wallet split on purpose (TN10, or a few KAS on mainnet).

The live router runs `kx402` from its local checkout on `main`, so none of this is in use until that
checkout moves. Deferred by the owner: pinning and the other items below. A new npm version: the owner
is told first.

### 6.1 Still needed for concurrent settlements

Today the router settles one Kaspa payment at a time (`payKaspaSerial`) because each call starts its
own `kx402` process, each process picks the largest coin (`core.mjs:817`), and two processes pick the
same one. A payment takes seconds to minutes, so that queue is the router's throughput.

What `kx402` needs, in order:

1. **Coin pinning.** `kx402 pay … --funding-outpoint <txid>:<index>`, and the same as an option of
   `payExact`. With a pin, `selectFundingUtxo` uses that coin or fails; it never falls back to another.
2. **A coin listing.** `kx402 utxos --json`: outpoint, amount, DAA score. The router builds its pool
   from this instead of opening its own node connection.
3. ~~**What was spent and what came back.**~~ Done (§6.0). The JSON result names the outpoint it spent and the change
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

## 8. Order

1. ~~Revive the float~~ done (§1.1). Deploy the hardening, the new rebalancer and the alerter (§2):
   one router restart, the owner is told first.
2. Get listed and get one outside payment (§10): this is what stands between the router and any traffic.
3. Polygon and Arbitrum switched on (§3), each certified with one cent.
4. Check the settlement result after each inbound call; make the outbound gateway ask before collecting.
5. `kx402`: prove a multi-coin payment end to end; pinning and the coin pool when there is traffic.
6. NEAR Intents (§4): parked.

---

## 9. Decisions (owner, 2026-12-22)

| # | Question | Decision |
|---|---|---|
| 1 | Stop the hung rebalancer, repair the float | **Go**, dry run first; timeout on the unit; the rebalancer picks up its own change coins. Done (§1.1). |
| 2 | Seed bot's wallet | **Its own.** Done (§11). |
| 3 | Deploy the hardening | **Go**, after the float repair; the owner is told before the restart. |
| 4–7 | Price sources, age and spread; limits; alert reminder; README wording | **Approved as proposed.** |
| 8 | More direct chains | **Polygon and Arbitrum**, receiving at `0x338b4862E4A084423e5Ab8BF3D3a1C817092eF43`. No Solana, World Chain or Monad for now. |
| 9 | Where income goes | Stays at the receiver; its key is off the server. |
| 10 | Sweep | $20 a chain, by hand, to the owner's wallet. |
| 11–16 | NEAR Intents | **Parked** (§4). |
| 17 | Float beyond Base | **None.** |
| 18 | Outbound float | The owner tops up `0xCB3f38582762CF22814968a789642c8717619dd9` (Base, USDC) with about $10 by hand. |
| 19 | `kx402` | **Go now** for multi-coin funding and for spent and change outpoints in the result (§6.0). Pinning and the rest deferred. The owner is told before a new npm version. |
| 20 | This branch | Scan for LAN addresses, host names, local paths and webhook URLs, then push and open the pull request. |

### Still open

1. **The router restart** that deploys §2, the new rebalancer and (if wanted at the same time) §3.
2. **Base's receiver:** `0x338b…eF43` was given for Polygon and Arbitrum. Base keeps `0xF2d9…0C20`
   unless the owner says to move it too.
3. **Outbound float against its day limit.** With about $10 in a wallet whose key is on the server, a
   leaked shared secret could spend $3 a day (the limit of §2.2) until noticed. Keep $3, or raise the
   float and accept that.
4. **`kx402`:** push the branch? Prove a multi-coin payment on TN10 or with a few KAS on mainnet?
5. **Listing** (§10): which of the first steps to take.

---

## 10. Why the router has had no paying traffic since July

### What the records show

| Record | What it says |
|---|---|
| Base chain, receiver `0xF2d9…0C20` | 11 payments in all, $0.46, from **2 payer addresses**, the last on 2026-07-26 04:50 UTC. The certification and the tests of July account for payments of this kind; nothing marks any of them as a buyer who was not us. |
| Router's failure log | one entry, our own test (§1) |
| Router's request log | **none exists.** The units' journal is not kept, and the router writes no access log, so we cannot say how many unpaid 402 probes arrived, or from whom. Cloudflare's analytics for the host would show request counts; that is on the owner's dashboard. |
| Float | from 2026-11-02 the payer could not fund any call (§1). A buyer in those seven weeks would have got a 502. The failure log shows nobody tried. |

### What the marketplaces show (read 2026-12-22, 23:00 UTC)

| Place | Listed? | Evidence |
|---|---|---|
| Coinbase CDP Bazaar | **No** | the merchant lookup for our receiver returns `total: 0`; no entry among the 52,154 resources paged; a search for the host returns nothing. A search for "kaspa" returns 20 resources from three other sellers. |
| x402scan | **No** as a server (the host's page is "Not Found"). The receiver is known as a recipient, from chain data: 11 transactions, $0.46, 2 buyers, last 2026-07-26. | x402scan registers a server from `/openapi.json`; the router answers 404 there, and at `/.well-known/x402` and `/llms.txt`. |
| agentic.market | **No** | its search for "kaspa" returns the same three other sellers |
| GitHub lists of x402 services | **No** | six "awesome-x402" lists read; none mentions Kaspa |

How a listing comes about, from the x402 and CDP documentation: the Bazaar catalogs a resource **when
the facilitator settles a payment whose payload echoes the resource's `bazaar` extension**. Declaring
the extension on the server catalogs nothing by itself, and a buyer whose client does not echo it
catalogs nothing either. Search results are then ranked by calls and distinct payers **over the last 30
days**, with the completeness of the description and output schema. We could not find a stated expiry;
that the router is absent after 11 settlements means either the July payments did not echo the
extension, or entries without recent activity drop out. Which one is not known.

### What a crawler or an agent sees at the router today

- One resource URL, `/call`, for seven different services at seven prices. A catalog shows one entry
  whose description says "pay USDC, the router pays a Kaspa service" and never says what a buyer gets.
- The output example is a placeholder.
- No `openapi.json`, so x402scan cannot register it at all.
- `/call` without a service answers 402 (kept on purpose for crawlers) but a payment to it is refused.

### The plain reading

Nobody can find it, and for seven weeks it could not have served them. Price is probably not the first
problem: the cheapest call is 4 cents. The services themselves (Kaspa address
exposure, KRC-20 research, covenant review) serve a small audience, and that audience mostly holds KAS
and can pay the gateways directly without the router.

### What to try first, in order

1. **Deploy §2 and keep the float whole**, so a first buyer is served. Without this the rest is wasted.
2. **Get catalogued with one real payment per service**: pay each service once from a wallet that is
   not the operator's usual one, with a current x402 client that echoes the `bazaar` extension, and
   then read the merchant lookup to see the entry appear. About $1 in all. If no entry appears, the
   fault is in our declaration and we learn that for a dollar.
3. **One resource per service** (`/call/ask`, `/call/research`, …), each with a description of what the
   buyer gets, a real output example, and its own price. Seven findable entries instead of one vague one.
4. **Serve `/openapi.json`** (and `/llms.txt`) and register the host on x402scan.
5. **Lead with the two services an agent on Base might want without caring about Kaspa**: `ask`
   (a question answered for 4 cents) and `research` (a token risk report). The rest are for Kaspa users.
6. **Keep a request log** (service, status, whether paid; no addresses of callers) so that the next time
   this question is asked there is an answer.
7. Only then spend on reach: lists, posts, the seed bot's links pointing at a service a reader can pay
   for from Base.

**Written (branch `feat/discovery`, owner's go of 2026-12-22, not deployed):**

- Step 3: `GET /call/<service>` is a resource of its own for each of the seven services, with a
  description of what the buyer gets, its parameter, and its own price (`src/catalog.mjs`). An unpaid
  probe gets its 402 without any parameter; a paid call with the parameter missing is refused before
  any KAS is paid, and the buyer is not charged. `/call?service=` still works and no longer declares
  the discovery extension.
- Step 4: `/openapi.json` in the form x402scan registers from, and `/llms.txt`.
- Step 6: a request log (`src/request-log.mjs`): time, service, status, paid or not, network. Nothing
  about the caller and none of the request's input.
- **Missing: an output example per service.** The discovery extension carries an output only as an
  example, and an invented one is what was wrong before. Real ones come from the first paid call of
  each service.

Step 2 (about a dollar on mainnet) has the owner's go, after the deploy.

---

## 11. The seed bot's wallet

The seed bot paid the gateways from the router's payer wallet. Since 2026-12-22 it has its own wallet,
`kaspa:qr0j5002l2kz9q2phmgk0p2ke2nxxelk3g9jf7yqdd5pwm26f4tyxmhw53c6e`, so the router's float is the
router's alone and the bot's payments can be told apart on chain. The wallet is empty until the owner
funds it; the bot does not pay until then.

---

## 12. Record, 2026-12-23

### Deploy (00:32 UTC)

PR #1 merged as `b995800`; the live checkout moved to it, the router was restarted and the rebalance
timer started. After the restart: `/health` 200; quoting from four sources; Base only; limits at their
defaults; rebalancer `healthy` (one payer coin). The alerter ran eight times in the next 22 minutes and
posted nothing; before the deploy it posted on every run.

### Polygon and Arbitrum certified (00:56 UTC)

A copy of the deployed router on a spare port, with `EXTRA_ACCEPTS` set, was paid once on each chain
by the test buyer for `research` ($0.12). Both remain **off** on the live router.

| Chain | USDC settlement | Arrived at `0x338b…eF43` | KAS leg |
|---|---|---|---|
| Polygon | `0x3e6bc3a8c7e3e79e177edeaf4e2294c3a39b6a719e0ccc717c7de042a0eba7f3` | 0.12 USDC | `6ca4232f155c1da0a6be0a527f250b38289157b3df5528d2fba267069b23b579` |
| Arbitrum | `0x37911ce368bd0547a45d01d5cc256841790cf444c1ea50900f8ba1f5d5a22996` | 0.12 USDC | `10255f7f326100d87f10ff886a350cf5a855faf99cb3d2b9d74004e439e777c1` |

**Side effect, not intended:** these payments echoed the discovery extension, and the Bazaar now
lists `https://router.kaspa-402.org/call` under the Base receiver (one entry, the old description,
last updated at the time of the second payment). It answers the open question of §10: a payment that
echoes the extension is what catalogs a resource. The listing payments proper were meant to wait for
the per-service resources.

### `kx402` multi-coin, proven on mainnet (00:55 UTC)

From a test wallet holding one coin of 3 KAS and five of 1.4 KAS, with `kx402` at `728f804`:

| | Payment 1 (`ask`) | Payment 2 (`research`) |
|---|---|---|
| Transaction | `2a5e3b20e1da89013a9e4179d2bd1f8a4c952b32191ee0da356905eadf6c8bc2` | `ec83eda933c92c6b17fac0c38103da6b3d37507ae1aa9f7341cb9361dfacc394` |
| Paid | 1.36474801 KAS | 4.54916004 KAS |
| Coins spent | 1 (3 KAS) | 4 (1.61525199 + 3 × 1.4 KAS) |
| Fee | 0.02 KAS | 0.02 KAS (mass 5,390) |
| Change | output 1, 1.61525199 KAS | output 1, 1.24609195 KAS |
| Gateway | payment accepted; **the `ask` backend answered 502** | 200, settled, result returned |

The `spent` and `change` lists in each result match the chain. Payment 2 spent payment 1's change
coin, as listed.

### Output examples: one direct KAS call per service, from the router's payer

| Service | Transaction | KAS | Result |
|---|---|---|---|
| exposure | `d6b1e07d992a1355617fabddafb1e4a28109f9e72d30c6ac2cddd4e234615944` | 4.54916004 | **paid, no output: backend timed out** |
| ghost | `cbcff01a2eecb66d54a0d5579868e9b9c5ec12d1bee36142a7732006c0bc0577` | 4.54916004 | output captured |
| redteam | `e407f1435b854c9047633902af6e607e36319a7c5f37fd7d64833c0408ce9038` | 9.09832009 | output captured; in `src/output-examples.mjs` |
| cluster | `a8e2b978e84dc6c15ef7f4841980605d92559c95ddd5c8d0b239132f80e0e642` | 6.82374006 | output captured (a one-member cluster) |
| reserve | — | — | not called: no covenant address chosen for the example |

`research` has its example from the certification above. All of this KAS went to the operator's own
payee wallet.

### Found on the way

1. **`ask` is down:** its backend answers 502 after the payment is accepted. Through the router the
   buyer is not charged, but nobody is served.
2. **`exposure` timed out** (55 s) on a busy address, after payment.
3. **The live `kx402` hung three times in a row** on a node that does not answer (four minutes each,
   nothing broadcast). The fix is in `feat/multi-coin-funding`; the live checkout is unchanged. Until
   it moves, a buyer's call can end in a 502 after three minutes (not charged).
4. **The written summaries are not reliable.** The `ghost` summary contradicted its own figures
   (inflow stated as 3,685 KAS where the figures say 109.5; a net inflow described as a loss). The
   examples in this repository leave the model-written summary out.

### Later on 2026-12-23

- PR #2 merged as `aa51144`; **not yet deployed** to the live router.
- The live `kx402` checkout was moved to `728f804` (multi-coin funding, node fallback) at 01:05 UTC;
  three build-only dry runs from the router's payer succeeded afterwards.
- `exposure` retried once on the operator's own, quieter address: transaction
  `373adebdd5d313f21cc10b4db53ee122766c645407f414942e075435dc8225ce`, 4.56685024 KAS, output captured.
- Output examples now exist for research, redteam, ghost, cluster and exposure
  (`src/output-examples.mjs`). Each is the answer to the example input the catalog shows, is about an
  address of the operator's own, names nobody else's address, and carries no model-written summary.
  Missing: `ask` (its backend is down) and `reserve` (no covenant address chosen).

## 13. Record, 2026-12-25: a failed Base call must read as a failure

### What was wrong

One paid call was made to every Base target through the outbound gateway, from the operator's own
wallet. Five were served. `tripadvisor` (403 from its own backend) and `alchemy` (500 "Internal
error") failed twice each, and `deepgram` cannot be paid at all: it offers only the `upto` scheme and
the router speaks `exact`.

The four failed calls were answered **as successes**. `/outbound` returned `200 {ok: true}` with the
Base service's error inside it, so the collecting gateway kept the KAS, counted the call as served and
wrote no failure record. A customer would have paid for nothing, with nothing on the refund list.

### What changed (branch `fix/outbound-failed-base-call`; not deployed until the owner says)

- **A Base call that returns no result is an error.** A non-2xx Base answer, or a payment that could
  not be made, is answered `424` with `ok: false`. The gateway then records the payment as taken and
  not served, which is what the refund watch reads. `424` and not a 5xx: the gateway tries a 5xx a
  second time, and a second try would pay the Base service a second time.
- **Every such failure is written** to `~/.k402/router-failed-outbound.jsonl` (target, status, the
  Base status). The alerter posts when the file grows. The file names no caller.
- **`tripadvisor`, `alchemy` and `deepgram` are removed** from the targets and so from the index page.
- **The test target is not offered** unless `ECHO_URL` is set, which it is not in production.
- **Each target is checked without paying** (`src/target-health.mjs`): an unpaid request with an
  example input, at the start and every `TARGET_CHECK_MIN` minutes (10; a failed check is repeated
  after one minute). The target is on only while it answers 402 with an `exact` offer on the router's
  network at or under its listed price. The index page publishes the result as
  `outboundTargetStatus`; the gateways' backend reads it and refuses a call to a target that is off
  before any KAS is asked.
- **A target whose last two paid calls failed is taken off** until the router is restarted, and the
  alerter says so. To bring it back: restart, then make one paid call to it from the operator's wallet.

### What the free check cannot see

A target that offers correctly and fails after the payment (as `tripadvisor` and `alchemy` did) passes
the free check. It is caught by the paid calls themselves: at most two customers pay for nothing, both
are on the gateway's failure list, and the target is then off.

### Tested

Unit tests (`test/target-health.test.mjs`). On Base Sepolia, a second router on a spare port against
the test target's `/fail` route (offers, then answers 500): two calls answered `424`, both logged, the
third refused with `503` because the target was off. On mainnet: one paid call after the deploy (below).


## 14. Record, 2026-12-25 (later): listing text, examples, and a failed call on the USDC path

Before any listing payment, the owner asked for four things. Branch `fix/listing-text-and-examples`.

- **Ownership is "likely", not "provable".** The descriptions of `exposure` and `cluster` now say the
  addresses are likely controlled by the same owner, name the evidence (coins spent together in one
  transaction) and say where it fails (several parties funding one transaction, as covenant and
  relayed transactions do). A test keeps the word "provably" out of descriptions and examples.
- **Examples come from a throwaway wallet.** Four new addresses were funded once and paid each other
  a few KAS; the `ghost`, `cluster` and `exposure` examples are real paid answers about one of them,
  and every example input is that address. No example is about, or names, a working wallet.
- **"Charged only when the service answers", proven on the USDC path.** One call to the live router's
  `/call/ghost`, paid in USDC by the test buyer, for a transaction id that does not exist. The router
  paid the gateway in KAS, the gateway's backend failed, the gateway recorded the payment as taken and
  not served (payer: the router), and the router answered an error. The buyer's USDC balance was the
  same before and after and no USDC transfer left the buyer: the settlement was cancelled.
- **Found on the way:** the buyer received the proxy's HTML "502 Bad gateway" page instead of the
  router's JSON, so never read "you were not charged". The router now answers 500 with the JSON.
- **A fund trace by transaction id** was paid once and matches the listing: where the funds came
  from, where they went, the fee.

### Later the same day: the services' own text, the fund trace, and `reserve`

- The `exposure` and `cluster` services themselves now say "likely controlled by the same owner",
  with the evidence and its limit, so the examples carry their answers whole (only the written
  summary is left out, as before). `cluster` names its total `totalHeldKas`.
- **The fund trace reported wrong amounts.** A source was credited with the size of its coin (6 KAS)
  instead of what it sent to the address (2.5), and in a transaction the address funded together with
  another, the whole payment was counted as sent by it although it came out ahead. It now counts, per
  transaction, what the address ended up with; received less sent less fees equals the balance
  change. Tested against the throwaway wallet's three transactions and confirmed with a paid call.
  The example carries the counterparty lists again.
- **`reserve` has no example input** (an ordinary address is not a covenant). The catalogs reject a
  declaration whose example does not satisfy its own schema, so `reserve` is sold and described in
  `/openapi.json` but is not declared to the catalogs until a covenant address of the operator's own
  exists.
- A failed call on the USDC path now reaches the buyer as JSON: status 500, "the Kaspa service did
  not return a result — you were not charged" (checked on mainnet after the deploy; USDC unchanged).
- **Examples recaptured once more** after the services got one definition of counterparty, stated in
  the answer: the traceability report and the fund trace now count the same three for the throwaway
  wallet (they said two and three). The address reports also answer an error, never zeros, when the
  chain data cannot be read; on the USDC path that is the router's "you were not charged" answer
  (proven with the data made to fail for one paid call).

## 15. Record, 2026-12-25 (evening): the six listing payments, and a refusal with no reason

Six services were paid once each through the live router, in USDC on Base, by the test buyer
(`0xCB3f…9dd9`): `ask`, `research`, `exposure`, `ghost`, `cluster`, `redteam`. All six were served and
settled ($0.82 in all, to the router's receiver). `reserve` is not declared (§14).

The first attempt at `ask` was refused: 402, an empty body, no Kaspa payment made, no USDC moved.
The reason was in a response header the buyer script did not print, and the router logged nothing.
The same call two minutes later went through. **The cause of the refusal is not known.**

Since then (branch `fix/refused-payment-reason`) a refused payment is answered with its reason in the
body (`error`, `reason`, `stage`), written to the journal, and recorded in the request log as
`refused`. Addresses are cut out of the reason: the log still keeps nothing about the caller.

### Names (owner, 2026-12-25)

A catalog shows each entry's `serviceName`. The six entries carried a different title each, all
beginning with "Kaspa"; agentic.market labelled the provider "Kaspa", and the `exposure` entry lost
its name altogether: at 33 characters it was one over the catalog's limit of 32. The names are now
`k402 Ask`, `k402 Token risk`, `k402 Exposure`, `k402 Fund trace`, `k402 Cluster` and
`k402 Script review`: the operator's brand first, so nothing can be read as the Kaspa project itself.
A test holds every name to the catalog's own check. A catalog entry is refreshed only by a payment.

## 16. Before Polygon and Arbitrum are switched on (2026-12-30)

Both were certified on 2026-12-23 (§12) and stay **off** until the owner's go. Checked against each part
that has to handle a payment on `eip155:137` or `eip155:42161`:

| Part | Polygon, Arbitrum |
|---|---|
| The 402 (`src/accepts.mjs`) | ready: three `accepts` when `EXTRA_ACCEPTS` is set; Circle's native USDC (`USD Coin`, version 2, 6 decimals) from the installed x402 package, now held to those values by a test |
| Facilitator | ready: the CDP facilitator settles both (§3); it has no testnet for either, so a check is a cent-sized mainnet payment, as on 12-23 |
| Request log, own payers, latency | ready: the network is recorded per paid call; `own` compares the payer with `OWN_PAYERS`, which holds for every EVM chain; the published latency is per service, whatever the network |
| Delivery and the undelivered list | ready: the settlement's network comes from the facilitator's answer and is written with the transaction |
| The router's alerts | ready: they count failures and undelivered answers, whatever the network |
| Payout limits | unchanged: they cap what the router pays out (KAS, and USDC on Base), not what it receives |
| `/` | fixed here: the `corridor` line named Base alone; it now follows the networks offered |
| The operator's watches (refund, outside payers, conversion report) | made to follow the networks the router's settings offer, so they start watching a chain when it is switched on and not before. They also say when a new chain's receiver holds more than the $20 sweep threshold (§9, decision 10) |

**What changes for buyers and listings.** The 402 lists three entries, same price; `/`, `/llms.txt`,
`/openapi.json` and the per-service descriptions say "USDC on Base, Polygon or Arbitrum". A catalog entry
is refreshed only by a payment (§15): one paid call per listed service, the same six as on 12-25, about
$0.82 at today's prices, paid on Base by the operator's buyer to the operator's receiver.

**The switch.** `EXTRA_ACCEPTS=eip155:137=0x338b4862E4A084423e5Ab8BF3D3a1C817092eF43,eip155:42161=0x338b4862E4A084423e5Ab8BF3D3a1C817092eF43`
in the router's settings, and a restart of the router; the watches pick it up on their next run.
