// What every refusal and failure tells a machine, beside the wording a person reads: a stable `code`, whether the
// payer was `charged`, whether repeating the request may work (`retryable`) and after how long
// (`retryAfterSeconds`). The wording stays as it was; these fields are added to it.
//
// `charged` is true, false or "unknown". It is false only where the router knows no payment was taken:
//   • the request was answered before the payment gate (no payment was verified, so none can be settled);
//   • the payment was refused at verification;
//   • the paid handler answered >= 400, which makes the x402 middleware cancel the settlement before it is
//     attempted (@x402/express: `if (res.statusCode >= 400) cancellationDispatcher.cancel()`; server.mjs handleCall).
// It is "unknown" where a settlement was attempted and its outcome is not confirmed (the facilitator answered
// that it did not settle, but a transfer can still land), and where the router cannot see whether the payer was
// charged upstream. It is true where a payment is known to have been taken and the request was not served: the
// outbound corridor, where a collecting gateway took the KAS before calling the router; and a payment sent again
// after this router settled it (payment_already_used: the earlier request was charged, this one is not served).
//
// `retryable` means repeating the same request, with a new payment where one is needed, may succeed without
// any change to it. `retryAfterSeconds` is there only when a wait is known to be needed; otherwise null.

export const OUTCOMES = {
  rate_unavailable: { charged: false, retryable: true, retryAfterSeconds: 60,
    meaning: "The router is not quoting: its KAS-USD rate is stale or its sources disagree. No payment is asked." },
  payout_limit_day: { charged: false, retryable: true, retryAfterSeconds: 3600,
    meaning: "The router's own payout limit for the UTC day is reached. No payment is taken." },
  payout_limit_call: { charged: false, retryable: false, retryAfterSeconds: null,
    meaning: "This call would cost more than the router's payout limit per call. No payment is taken." },
  service_not_ready: { charged: false, retryable: true, retryAfterSeconds: 300,
    meaning: "The Kaspa service is not taking calls right now (switched off, or its gateway is not offering). No payment is asked." },
  payer_limit: { charged: false, retryable: true, retryAfterSeconds: null,
    meaning: "The router's Kaspa payer refused before signing, for its operator's spending limits. No payment is taken; it may work again when the payer's budget period rolls on." },
  bad_input: { charged: false, retryable: false, retryAfterSeconds: null,
    meaning: "The Kaspa service refuses this input (see `reason`). No payment is asked or taken." },
  missing_parameter: { charged: false, retryable: false, retryAfterSeconds: null,
    meaning: "A required parameter is missing. No payment is taken." },
  unknown_service: { charged: false, retryable: false, retryAfterSeconds: null,
    meaning: "No such service. No payment is asked or taken." },
  gone: { charged: false, retryable: false, retryAfterSeconds: null,
    meaning: "This resource is gone; each service has its own address (see `services`). No payment is asked or taken." },
  payment_refused: { charged: false, retryable: false, retryAfterSeconds: null,
    meaning: "The payment facilitator refused the payment at verification (see `reason`). This request did not charge you; it speaks for this request only, not for any other request made with the same payment. A new, valid payment may succeed." },
  payment_unrecognized: { charged: false, retryable: false, retryAfterSeconds: null,
    meaning: "The payment carries no authorization this router can recognize (a network, payer and nonce it keys payments by), so it could not be kept from being used twice; it was refused before the service ran. No payment is taken." },
  payment_already_used: { charged: true, retryable: false, retryAfterSeconds: null,
    meaning: "This payment was already used by an earlier request to this router, and that earlier request was charged; this one was not served. `charged` is \"unknown\" while that earlier request is still being completed, or when its settlement did not confirm. Sign a new payment to call again." },
  facilitator_unavailable: { charged: false, retryable: true, retryAfterSeconds: 60,
    meaning: "The payment facilitator could not be reached or failed while checking the payment. Nothing was settled." },
  settlement_failed: { charged: "unknown", retryable: false, retryAfterSeconds: null,
    meaning: "The service answered, then the payment's settlement did not complete (see `reason`), and we can't confirm whether you were charged. Check your balance before paying again." },
  kaspa_leg_failed: { charged: false, retryable: true, retryAfterSeconds: 60,
    meaning: "The Kaspa service did not return a result. The settlement was cancelled before it was attempted." },
  client_gone: { charged: false, retryable: true, retryAfterSeconds: null,
    meaning: "The connection closed before the answer was ready. The settlement was cancelled before it was attempted." },
  forbidden: { charged: "unknown", retryable: false, retryAfterSeconds: null,
    meaning: "Outbound corridor: the caller is not one of the operator's collecting gateways." },
  outbound_bad_request: { charged: "unknown", retryable: false, retryAfterSeconds: null,
    meaning: "Outbound corridor: unknown target, a target above the collecting gateway's tier, or invalid input. The router cannot see whether the collecting gateway took payment; the gateway's own record says." },
  outbound_not_served: { charged: true, retryable: false, retryAfterSeconds: null,
    meaning: "Outbound corridor: the collecting gateway had taken the payment and the Base service was not paid or gave no result. The gateway records it as taken and not served, for a refund." },
};

// The fields for one outcome, to spread into an answer's body beside its wording.
export function outcome(code, overrides = {}) {
  const o = OUTCOMES[code];
  if (!o) throw new Error(`unknown outcome code '${code}'`);
  return { code, charged: o.charged, retryable: o.retryable, retryAfterSeconds: o.retryAfterSeconds, ...overrides };
}

// For /llms.txt: one line per code.
export const outcomeLines = () => Object.entries(OUTCOMES).map(([code, o]) =>
  `| \`${code}\` | ${o.charged} | ${o.retryable} | ${o.retryAfterSeconds ?? "-"} | ${o.meaning} |`);

// For /openapi.json: the body of every error answer.
export const ERROR_SCHEMA = {
  type: "object",
  required: ["error", "code", "charged", "retryable", "retryAfterSeconds"],
  properties: {
    ok: { const: false },
    error: { type: "string", description: "What happened, in words for a person." },
    code: { type: "string", enum: Object.keys(OUTCOMES), description: "Stable, machine-readable cause; see x-codes." },
    charged: { oneOf: [{ type: "boolean" }, { const: "unknown" }],
      description: "Whether the payer was charged for this request. false only when certain; \"unknown\" when a settlement was attempted and its outcome is not confirmed." },
    retryable: { type: "boolean", description: "Whether repeating the same request (with a new payment where one is needed) may succeed without changing it." },
    retryAfterSeconds: { type: ["integer", "null"], description: "How long to wait before repeating, when a wait is known to be needed." },
    reason: { type: "string" }, detail: { type: "string" },
  },
  "x-codes": OUTCOMES,
};
