import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OUTCOMES, outcome, ERROR_SCHEMA } from "../src/outcomes.mjs";
import { refusalBody } from "../src/refused-payment.mjs";
import { badInputAnswer } from "../src/upstream.mjs";
import { goneAnswer, openapiDocument, llmsTxt } from "../src/catalog.mjs";

const FIELDS = ["code", "charged", "retryable", "retryAfterSeconds"];

test("every code says charged (true, false or \"unknown\"), retryable and retryAfterSeconds, and means something", () => {
  for (const [code, o] of Object.entries(OUTCOMES)) {
    assert.match(code, /^[a-z]+(_[a-z]+)*$/, code);
    assert.ok([true, false, "unknown"].includes(o.charged), code);
    assert.equal(typeof o.retryable, "boolean", code);
    assert.ok(o.retryAfterSeconds === null || (Number.isInteger(o.retryAfterSeconds) && o.retryAfterSeconds > 0), code);
    assert.ok(o.meaning.length > 20, code);
    assert.deepEqual(Object.keys(outcome(code)), FIELDS);
  }
  assert.throws(() => outcome("no_such_code"));
});

test("charged is false only for answers given before the payment gate, refused at verification, or whose settlement was cancelled", () => {
  // Each of these is answered before a payment is verified, refused at verification, or answered >= 400 by the paid
  // handler, which cancels the settlement before it is attempted (server.mjs handleCall; @x402/express).
  const certain = ["rate_unavailable", "payout_limit_day", "payout_limit_call", "service_not_ready", "payer_limit", "bad_input",
    "missing_parameter", "unknown_service", "gone", "payment_unrecognized", "payment_refused", "facilitator_unavailable", "kaspa_leg_failed", "client_gone"];
  assert.deepEqual(Object.keys(OUTCOMES).filter((c) => OUTCOMES[c].charged === false).sort(), [...certain].sort());
  assert.equal(OUTCOMES.settlement_failed.charged, "unknown");   // a settlement was attempted: never "false"
  assert.equal(OUTCOMES.outbound_not_served.charged, true);      // the collecting gateway had taken the KAS
});

test("a refused payment: verification is not charged; a failed settlement is \"unknown\"", () => {
  assert.equal(refusalBody({}, { stage: "verification", reason: "x" }).charged, false);
  assert.equal(refusalBody({}, { stage: "verification", reason: "x" }).code, "payment_refused");
  const s = refusalBody({}, { stage: "settlement", reason: "x" });
  assert.equal(s.charged, "unknown");
  assert.equal(s.code, "settlement_failed");
});

test("the answers built outside server.mjs carry the fields", () => {
  for (const body of [badInputAnswer("not a Kaspa address"), goneAnswer("https://x")]) {
    for (const f of FIELDS) assert.ok(f in body, f);
    assert.ok(body.code in OUTCOMES);
  }
});

test("every error answer the server writes carries a code from the table", () => {
  const src = readFileSync(new URL("../src/server.mjs", import.meta.url), "utf8");
  // each `.status(<n>).json(…)` with a 4xx/5xx status, a named error status, or the outbound failure helper
  const calls = [...src.matchAll(/\.status\((\d{3}|CLIENT_GONE|status)\)\.json\(([^;]*)\);/g)];
  assert.ok(calls.length >= 16, `found ${calls.length}`);
  for (const [whole, status, args] of calls) {
    if (/^\d+$/.test(status) && Number(status) < 400) continue;
    assert.ok(/outcome\("|outcome\(over|outcome\(e\.name|badInputAnswer|goneAnswer/.test(args), `no outcome in: ${whole.slice(0, 140)}`);
  }
  for (const m of src.matchAll(/outcome\("([a-z_]+)"\)/g)) assert.ok(m[1] in OUTCOMES, m[1]);
});

test("the codes are documented in /openapi.json and /llms.txt", () => {
  const doc = openapiDocument({ baseUrl: "https://x", prices: { ask: "$0.04" }, payOn: "Base" });
  assert.deepEqual(doc.components.schemas.Error, ERROR_SCHEMA);
  assert.deepEqual(doc.components.schemas.Error.properties.code.enum, Object.keys(OUTCOMES));
  assert.equal(doc.paths["/call/ask"].get.responses["5XX"].content["application/json"].schema.$ref, "#/components/schemas/Error");
  assert.ok(doc.paths["/status"]);
  const txt = llmsTxt({ baseUrl: "https://x", prices: { ask: "$0.04" }, payOn: "Base" });
  for (const code of Object.keys(OUTCOMES)) assert.match(txt, new RegExp("`" + code + "`"));
  assert.match(txt, /\/status/);
});
