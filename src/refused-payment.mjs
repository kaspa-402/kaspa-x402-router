// When a buyer's payment is refused, say why. The x402 middleware answers a refused payment with
// 402, the reason inside a base64 header and an empty body; nothing is logged. A buyer whose client
// does not decode the header learns nothing, and neither does the operator (2026-12-25: the first
// listing payment was refused and the reason was lost). This middleware, placed before the payment
// middleware, reads the reason from the answer's own headers, puts it in the body in plain words,
// and notes it for the request log (request-log.mjs writes `refused`). An unpaid 402, the ordinary
// offer, is left as it is.
import { paymentOf } from "./request-log.mjs";

const decode = (v) => { try { return JSON.parse(Buffer.from(String(v), "base64").toString("utf8")); } catch { return null; } };

// A reason fit to log and to show: one line, and no address or other long hex string (the log keeps
// nothing about the caller).
export function tidyReason(text) {
  const s = String(text ?? "").replace(/[^\x20-\x7e]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160).replace(/0x[0-9a-fA-F]{8,}/g, "0x…");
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
  };
}

// Express middleware; mount it before the payment middleware.
export function explainRefusedPayments({ log = console.error } = {}) {
  return (req, res, next) => {
    if (!paymentOf(req.headers).paid) return next();
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode !== 402) return json(body);
      const refusal = refusalOf((name) => res.getHeader(name));
      res.locals.refused = `${refusal.stage}: ${refusal.reason ?? "no reason given"}`;
      log(`payment refused at ${refusal.stage} (buyer not charged): ${refusal.reason ?? "no reason given"}`);
      return json(refusalBody(body, refusal));
    };
    next();
  };
}
