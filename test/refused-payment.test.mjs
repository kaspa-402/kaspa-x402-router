import test from "node:test";
import assert from "node:assert/strict";
import { tidyReason, refusalOf, refusalBody, explainRefusedPayments } from "../src/refused-payment.mjs";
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
  assert.deepEqual(body, { ok: false, error: "your payment was refused — you were not charged", reason: "invalid_exact_evm_payload_signature", stage: "verification" });
  assert.match(refusalBody({}, { stage: "settlement", reason: null }).error, /could not be settled — you were not charged/);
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
