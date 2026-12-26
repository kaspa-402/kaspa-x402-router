# Notes for work on this repository

Read `docs/MULTICHAIN.md` first: it holds the state of the live router, the owner's decisions and
what is open.

## Rules

- **Usage figures (owner, 2026-12-22):** no public text quotes a gateway's paid count as demand. That
  means the `paid_exact` counter of a Kaspa gateway's `/health`, and anything derived from it: it
  includes the operator's own calls (tests, the router's payments, the content bot). This holds for
  this repository's README and documents, the site, posts, and catalog descriptions. Where a number is
  wanted, use payments from outside buyers that can be shown on chain, and say what the number counts.
- **Examples and other people's addresses (owner, 2026-12-23):** never publish output about an address
  that is not the operator's own. Output examples (`src/output-examples.mjs`) are real answers about
  the operator's addresses, name no one else's address, and carry no model-written summary;
  `test/catalog.test.mjs` checks this.
  No example may be a risk report on anyone else's asset: the token report gets an example only for
  a token of the operator's own.
- **No charge without delivery (owner, 2026-12-23):** a service that cannot be served answers 503
  before any payment is asked (`src/upstream.mjs`). No service is listed or paid for a listing until it
  either works or answers 503 without charging.
- **Nothing is deployed and nothing on mainnet changes without the owner's go.** The live router runs
  from a checkout of `main`; a change there is a deploy. Work on a branch in a separate worktree.
- **This repository is public.** No keys, webhook URLs, LAN addresses, host names or machine-specific
  paths in code, documents, tests or commit messages.
- **Payout limits and the price rule are safety limits** (`src/limits.mjs`, `src/pricing.mjs`): never
  loosen them, or their tests, as a side effect of other work.
- **The request log keeps nothing about the caller** (`src/request-log.mjs`): no IP address, wallet
  address, user agent or request input. Keep it that way. The one thing derived from a payer is `own`:
  whether the payment came from one of the operator's own addresses (`OWN_PAYERS`), as true or false.
