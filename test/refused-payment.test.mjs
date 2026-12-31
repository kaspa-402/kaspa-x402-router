import test from "node:test";
import assert from "node:assert/strict";
import { tidyReason, refusalOf, refusalBody, explainRefusedPayments, REFUSED_WORDS, SETTLEMENT_FAILED_WORDS } from "../src/refused-payment.mjs";
import { requestRecord } from "../src/request-log.mjs";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const headers = (h) => (name) => h[name];
const PAID = { "payment-signature": b64({ accepted: { network: "eip155:8453" } }) };

function fakeRes(status, h = {}) {
  const res = { statusCode: status, locals: {}, sent: undefined, getHeader: (n) => h[n], json(body) { this.sent = body; return this; } };
  return res;
}

test("the reason is read from the header the refusal came with", () => {
  assert.deepEqual(refusalOf(headers({ "payment-required": b64({ x402Version: 2, error: "invalid_exact_evm_payload_signature", accepts: [] }) })),
    { stage: "verification", reason: "invalid_exact_evm_payload_signature" });
  assert.deepEqual(refusalOf(headers({ "payment-response": b64({ success: false, errorReason: "insufficient_funds" }) })),
    { stage: "settlement", reason: "insufficient_funds" });
  assert.deepEqual(refusalOf(headers({ "payment-required": b64({ accepts: [] }) })), { stage: "verification", reason: null });
  assert.deepEqual(refusalOf(headers({ "payment-required": "not base64 json" })), { stage: "verification", reason: null });
});

test("a reason is one line and names no address", () => {
  assert.equal(tidyReason("payer 0xCB3f38582762CF22814968a789642c8717619dd9 has\n too little"), "payer 0x… has too little");
  assert.equal(tidyReason(""), null);
  assert.equal(tidyReason("x".repeat(500)).length, 300);
});

test("the buyer reads the reason in the body, in plain words", () => {
  const body = refusalBody({}, { stage: "verification", reason: "invalid_exact_evm_payload_signature" });
  assert.deepEqual(body, { ok: false, error: REFUSED_WORDS, reason: "invalid_exact_evm_payload_signature", stage: "verification",
    code: "payment_refused", charged: false, retryable: false, retryAfterSeconds: null });
  assert.equal(refusalBody({}, { stage: "settlement", reason: null }).error, SETTLEMENT_FAILED_WORDS);
  assert.equal(SETTLEMENT_FAILED_WORDS, "the payment's settlement did not complete, and we can't confirm whether you were charged. Check your balance before paying again.");
  assert.equal(refusalBody(undefined, { stage: "verification", reason: null }).reason, "the payment facilitator gave no reason");
});

test("a refused payment: body rewritten, reason noted for the request log and written to the journal", () => {
  const lines = [];
  const mw = explainRefusedPayments({ log: (l) => lines.push(l) });
  const res = fakeRes(402, { "payment-required": b64({ error: "invalid_exact_evm_payload_signature" }) });
  mw({ headers: PAID }, res, () => {});
  res.json({});
  assert.equal(res.sent.reason, "invalid_exact_evm_payload_signature");
  assert.equal(res.locals.refused, "verification: invalid_exact_evm_payload_signature");
  assert.match(lines[0], /payment refused at verification.*invalid_exact_evm_payload_signature/);
  const rec = requestRecord({ path: "/call/ask", query: {}, headers: PAID, status: 402, services: { ask: {} }, refused: res.locals.refused, now: 0 });
  assert.deepEqual(rec, { ts: 0, route: "call:ask", status: 402, paid: true, network: "eip155:8453", refused: "verification: invalid_exact_evm_payload_signature" });
});

test("everything else is left alone: an unpaid offer, and a paid call that was served or failed", () => {
  const mw = explainRefusedPayments({ log: () => assert.fail("nothing to log") });
  const offer = fakeRes(402, { "payment-required": b64({ accepts: [{}] }) });
  mw({ headers: {} }, offer, () => {});
  offer.json({});
  assert.deepEqual(offer.sent, {});
  for (const status of [200, 500, 503]) {
    const res = fakeRes(status);
    mw({ headers: PAID }, res, () => {});
    res.json({ ok: status === 200 });
    assert.deepEqual(res.sent, { ok: status === 200 });
    assert.equal(res.locals.refused, undefined);
  }
  // an ordinary record has no `refused` field
  assert.ok(!("refused" in requestRecord({ path: "/call/ask", query: {}, headers: {}, status: 402, services: { ask: {} } })));
});

test("a facilitator's JSON error keeps its own words, not the correlation id, and still no address", () => {
  const raw = 'Facilitator verify failed (400): {"correlationId":"a71ecea29b113aaa-IAD","errorLink":"https://docs.cdp.coinbase.com/api-reference/v2/errors#invalid-request","errorType":"invalid_request","errorMessage":"resource.description: must be at most 500 characters; payer 0xCB3f38582762CF22814968a789642c8717619dd9 to kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77"}';
  assert.equal(tidyReason(raw), "Facilitator verify failed (400): invalid_request: resource.description: must be at most 500 characters; payer 0x… to kaspa:…");
  assert.equal(tidyReason("Facilitator verify failed (400): {not json"), "Facilitator verify failed (400): {not json");
});

test("after the handler answered, a refusal comes from the settlement: charged is \"unknown\", never false", () => {
  const mw = explainRefusedPayments({ log: () => {} });
  for (const [status, h] of [[402, {}], [402, { "payment-required": b64({ error: "x" }) }], [502, {}]]) {
    const res = fakeRes(status, h);
    res.locals.answered = true;                    // server.mjs sets it just before sending a result
    mw({ headers: PAID }, res, () => {});
    res.json(status === 502 ? { error: "facilitator settle failed" } : {});
    assert.equal(res.sent.code, "settlement_failed", `${status}`);
    assert.equal(res.sent.charged, "unknown", `${status}`);
  }
});

test("a facilitator failure while the payment is checked: not charged, try again in a minute", () => {
  const mw = explainRefusedPayments({ log: () => {} });
  const res = fakeRes(502);
  mw({ headers: PAID }, res, () => {});
  res.json({ error: "Facilitator verify failed (503): {\"errorMessage\":\"down\"}" });
  assert.deepEqual([res.sent.code, res.sent.charged, res.sent.retryable, res.sent.retryAfterSeconds], ["facilitator_unavailable", false, true, 60]);
  assert.match(res.sent.reason, /down/);
});
