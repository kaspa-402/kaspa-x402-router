// When a buyer's payment is refused, say why. The x402 middleware answers a refused payment with
// 402, the reason inside a base64 header and an empty body; nothing is logged. A buyer whose client
// does not decode the header learns nothing, and neither does the operator (2026-12-25: the first
// listing payment was refused and the reason was lost). This middleware, placed before the payment
// middleware, reads the reason from the answer's own headers, puts it in the body in plain words,
// and notes it for the request log (request-log.mjs writes `refused`). An unpaid 402, the ordinary
// offer, is left as it is.
import { paymentOf } from "./request-log.mjs";
import { outcome } from "./outcomes.mjs";

const decode = (v) => { try { return JSON.parse(Buffer.from(String(v), "base64").toString("utf8")); } catch { return null; } };

// A facilitator's error often arrives as "Facilitator verify failed (400): {json}", where the JSON starts with a
// correlation id and a link and the actual message comes last. Keep the prefix and the JSON's own words
// (errorType, errorMessage) instead, so a cut does not lose them.
function facilitatorWords(s) {
  const at = s.indexOf("{");
  if (at < 0) return s;
  let j;
  try { j = JSON.parse(s.slice(at)); } catch { return s; }
  const words = [j.errorType, j.errorMessage ?? j.message ?? j.error].filter((w) => typeof w === "string" && w);
  return words.length ? `${s.slice(0, at).trim()} ${words.join(": ")}` : s;
}

// A reason fit to log and to show: one line, and no address or other long hex string (the log keeps
// nothing about the caller).
export function tidyReason(text) {
  const s = facilitatorWords(String(text ?? "").replace(/[^\x20-\x7e]+/g, " ").replace(/\s+/g, " ").trim())
    .replace(/0x[0-9a-fA-F]{8,}/g, "0x…").replace(/\b(kaspa(?:test)?):[a-z0-9]{20,}/g, "$1:…").slice(0, 300);
  return s || null;
}

// Why the payment was refused, from the answer's headers: PAYMENT-REQUIRED carries `error` when the
// payment did not verify; PAYMENT-RESPONSE carries `errorReason` when it verified and did not settle.
// → { stage: "verification" | "settlement", reason } — reason is null when none was given.
export function refusalOf(getHeader) {
  const settle = decode(getHeader("payment-response") ?? getHeader("x-payment-response"));
  if (settle && settle.success === false) return { stage: "settlement", reason: tidyReason(settle.errorReason ?? settle.errorMessage ?? settle.error) };
  const required = decode(getHeader("payment-required"));
  return { stage: "verification", reason: tidyReason(required?.error ?? required?.invalidReason) };
}

export function refusalBody(body, { stage, reason }) {
  return {
    ...(body && typeof body === "object" ? body : {}),
    ok: false,
    error: stage === "settlement"
      ? "your payment could not be settled — you were not charged"
      : "your payment was refused — you were not charged",
    reason: reason ?? "the payment facilitator gave no reason",
    stage,
    // a settlement was attempted and the facilitator says it failed: charged is "unknown", not false (outcomes.mjs)
    ...outcome(stage === "settlement" ? "settlement_failed" : "payment_refused"),
  };
}

// Express middleware; mount it before the payment middleware. The paid handler sets `res.locals.answered` just before
// it sends a result; an error after that comes from the settlement, which was attempted, so `charged` is "unknown".
// Besides the 402 of a refused payment, the x402 middleware answers 402 with an empty body when the settlement throws,
// and 502 when the facilitator fails (@x402/express 2.19 dist/cjs/index.js, sendFacilitatorError and the settlement
// catch); those get their fields here too.
export function explainRefusedPayments({ log = console.error } = {}) {
  return (req, res, next) => {
    if (!paymentOf(req.headers).paid) return next();
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode !== 402 && res.statusCode !== 502) return json(body);
      const refusal = refusalOf((name) => res.getHeader(name));
      if (res.locals.answered) refusal.stage = "settlement";
      res.locals.refused = `${refusal.stage}: ${refusal.reason ?? "no reason given"}`;
      log(`payment refused at ${refusal.stage} (buyer not charged): ${refusal.reason ?? "no reason given"}`);
      if (res.statusCode === 502) {
        const reason = refusal.reason ?? tidyReason(body?.error);
        return json(refusal.stage === "settlement"
          ? refusalBody(body, { stage: "settlement", reason })
          : { ...refusalBody(body, { stage: "verification", reason }), ...outcome("facilitator_unavailable") });
      }
      return json(refusalBody(body, refusal));
    };
    next();
  };
}
