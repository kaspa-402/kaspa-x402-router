import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { acquireWalletLock, lockPath } from "../src/payer-lock.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "payer-lock-"));
const A = "kaspa:qqexampleaddress";

test("the lock file is the one kx402 uses: wallet-<16 hex of sha256(address)>.lock holding pid, who, since", async () => {
  const dir = tmp();
  const lock = await acquireWalletLock(A, { dir, who: "the rebalancer" });
  assert.equal(path.basename(lock.file), "wallet-6508fb196619863b.lock");
  const held = JSON.parse(fs.readFileSync(lock.file, "utf8"));
  assert.deepEqual([held.pid, held.who, typeof held.since], [process.pid, "the rebalancer", "number"]);
  lock.release();
  assert.equal(fs.existsSync(lockPath(A, dir)), false);
});

test("a held wallet is waited for, then given up on with the holder's name; a dead holder is taken over", async () => {
  const dir = tmp();
  const held = await acquireWalletLock(A, { dir, who: "kx402 pay" });
  await assert.rejects(acquireWalletLock(A, { dir, waitMs: 40, pollMs: 10 }), /in use by kx402 pay/);
  held.release();
  fs.writeFileSync(lockPath(A, dir), JSON.stringify({ pid: 2 ** 22 + 4321, who: "crashed", since: Date.now() }));
  (await acquireWalletLock(A, { dir, waitMs: 400, pollMs: 10, alive: () => false })).release();
});
