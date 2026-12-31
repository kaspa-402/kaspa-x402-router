// What each service is, for buyers and for the catalogs that index x402 services: a description of
// what the buyer gets, the parameters, and the shape of the answer. Used for the per-service
// resources (`/call/<service>`), the bazaar discovery extension, `/openapi.json` and `/llms.txt`.
// Pure: no network, no environment.
import { ERROR_SCHEMA, outcomeLines, outcome } from "./outcomes.mjs";

// The example address: a throwaway wallet made for the examples (2026-12-25), nobody's working wallet.
const KASPA_ADDRESS = "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77";

// `title` is what a catalog shows as the entry's name (its serviceName). It starts with the
// operator's brand, k402, so that no entry and no label a marketplace derives from the entries can
// be read as the Kaspa project itself. A catalog drops a name longer than 32 characters.
// params: name → { description, example, required }
export const SERVICE_INFO = {
  ask: {
    title: "k402 Ask",
    description: "Ask a question about Kaspa (protocol, mining, KRC-20, covenants, tooling) and get a written answer drawn from Kaspa documentation and source material.",
    tags: ["kaspa", "question-answering", "research"],
    params: { q: { description: "The question, in plain language", example: "How does Kaspa's GHOSTDAG order blocks?", required: true } },
    result: "The answer as text, with the material it was drawn from where available",
  },
  research: {
    title: "k402 Token risk",
    description: "Risk report for a KRC-20 token or KRC-721 collection on Kaspa: supply and mint state, holder concentration, deployer holdings, liquidity signs, risk flags and an overall risk level.",
    tags: ["kaspa", "krc20", "token-risk", "research"],
    // The example input is a token the operator of this service created (owner, 2026-12-27), so running the example
    // is a report on our own asset. No output example is declared for it (output-examples.mjs has none).
    params: { asset: { description: "krc20:<TICKER> or krc721:<NAME>", example: "krc20:LITRA", required: true } },
    result: "Token facts, a list of risk flags, a risk level and a short written summary",
    // the service's own result carries its own schemaVersion; when it is not "1", say what changed and when
    resultVersion: "2",
    resultChange: "Its schemaVersion is \"2\" since 2026-12-27. Changed meaning: facts.holders.top1Pct, top10Pct and top50Pct are shares of the supply that exists (minted less burned), over holders other than burn addresses (in \"1\" they were shares of the maximum supply, with burn addresses counted as holders); facts.market.priceUsd is the price in USD (in \"1\" it carried the index's price, which is in KAS); facts.market.marketCapUsd is on the supply that exists (in \"1\" the index's figure, which counts burned tokens), and volumeMcapPct is against it. New: facts.burned (the burned amount, with the burn address as evidence); the holder shares of maximum supply (top1PctOfMaxSupply, top10PctOfMaxSupply); priceKas, marketCapIndexedUsd, fullyDilutedUsd (price times maximum supply) and tradesBehindPrice; migration (when the project has announced a move to another standard, from its own published statement); and the risk level \"not assessed\" for such a token.",
  },
  exposure: {
    title: "k402 Exposure",
    description: "How traceable a Kaspa address is: other addresses likely controlled by the same owner, its counterparties, its on-chain footprint, and a low / moderate / high exposure score with a written reading. Links rest on coins spent together: evidence, not proof, and it can be wrong where several parties fund one transaction.",
    tags: ["kaspa", "forensics", "privacy", "address-analysis"],
    params: { address: { description: "A kaspa: address", example: KASPA_ADDRESS, required: true } },
    result: "Linked addresses, counterparty and footprint figures, an exposure level and a written reading",
  },
  cluster: {
    title: "k402 Cluster",
    description: "From one Kaspa address, the set of addresses likely controlled by the same owner, up to 12, with each balance and the total KAS they hold. Links rest on coins spent together, followed from address to address: evidence, not proof, and it can be wrong where several parties fund one transaction.",
    tags: ["kaspa", "forensics", "clustering", "address-analysis"],
    params: { address: { description: "The kaspa: address to start from", example: KASPA_ADDRESS, required: true } },
    result: "Member addresses with balances, the total held, and a written reading",
  },
  ghost: {
    title: "k402 Fund trace",
    description: "Follow the money on Kaspa. For an address: its main sources and destinations and the net flow over its recent transactions. For a transaction id: where the funds came from, where they went and the fee.",
    tags: ["kaspa", "forensics", "fund-trace"],
    params: { target: { description: "A kaspa: address or a transaction id", example: KASPA_ADDRESS, required: true } },
    result: "Sources, destinations, amounts and net flow, with a written reading",
  },
  redteam: {
    title: "k402 Script review",
    description: "Review of a Kaspa covenant script: disassembles it and flags known mistakes (no check of the outputs, constants baked in where a covenant id should be read, storage-mass and size limits, and others), each with a severity. A linter, not an audit: it gives no verdict that a script is safe.",
    tags: ["kaspa", "covenants", "script-analysis", "developer-tools"],
    params: { scriptHex: { description: "The covenant script, hex-encoded", example: "51", required: true } },
    result: "The disassembly and a list of findings with severities",
  },
  reserve: {
    title: "k402 Reserve statement",
    description: "A point-in-time statement of the KAS locked at a Kaspa covenant address: the coins found there, their sum, and the covenant ids where the chain shows them, stamped with the service's signature and with the steps to check it yourself. It states what the script controls at that moment, not solvency, and does not interpret the covenant's rules.",
    tags: ["kaspa", "covenants", "attestation", "proof-of-reserve"],
    // No example: the example address is an ordinary wallet, not a covenant, and no covenant of the
    // operator's own exists on mainnet yet. Without an example input the service is sold but is not
    // declared to the catalogs (see hasExampleInput).
    params: { covenantAddress: { description: "The covenant's kaspa: address", required: true } },
    result: "The coins found and their sum, covenant ids where shown, the service's signature and how to verify the statement",
  },
};

// The answer every call returns, whatever the service: the service's own result and the receipt
// of the Kaspa payment the router made for it.
// The version of the paid answer's fields. Under one version, names are only ever added: a name that is there
// keeps its meaning. The service's own result carries its own schemaVersion beside this one.
export const ANSWER_SCHEMA_VERSION = "1";
export const RESPONSE_SCHEMA = (info) => ({
  type: "object",
  properties: {
    schemaVersion: { type: "string", description: "Version of these field names; names are only added within a version" },
    ok: { type: "boolean" },
    via: { type: "string", description: "always kaspa-x402-router" },
    kaspaSettlement: {
      type: "object",
      description: "Receipt of the KAS payment the router made to the Kaspa service",
      properties: {
        network: { type: "string" }, txid: { type: "string" }, amountKas: { type: "number" },
        finality: { type: "string" }, explorer: { type: "string" },
      },
    },
    result: {
      type: "object",
      description: `${info.result}. It carries its own schemaVersion; where it reads the chain, readAt (DAA score, chain time, timestamp) says where the chain stood, and the transaction ids behind each claim are listed beside it.${info.resultChange ? ` ${info.resultChange}` : ""}`,
    },
  },
  required: ["ok", "result"],
});

export const inputSchemaFor = (info) => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(info.params).map(([name, p]) => [name, { type: "string", description: p.description }])),
  required: Object.entries(info.params).filter(([, p]) => p.required).map(([name]) => name),
});

export const exampleInputFor = (info) => Object.fromEntries(Object.entries(info.params).filter(([, p]) => p.example !== undefined).map(([name, p]) => [name, p.example]));

// The body of the unpaid 402: what an agent needs to decide, in one fixed, machine-readable object. The offer
// itself stays where x402 puts it (the PAYMENT-REQUIRED header, with the catalog declaration); this adds to it
// and changes nothing in it. `exampleOutput` is a real captured answer or absent; `typicalLatencyMs` is measured
// from the operator's own paid calls or absent. Neither is ever invented.
export const BODY_SCHEMA_VERSION = "1";
// When a buyer is charged. A payment is settled when the service has answered and the buyer's connection is still
// open (delivery.mjs); the router cannot see whether the answer then arrives, so the sentence does not say "delivered".
export const CHARGE_RULE = "You are charged only when the service answers and your connection is still open to receive it.";
// A service's description as the catalogs hold it (the offer's `description`). A change here changes what the catalogs
// show only after a listing refresh, which is one paid call per service. The CDP facilitator refuses a payment whose
// description is over LISTING_DESCRIPTION_MAX characters (its API schema's maxLength), so the service becomes unsellable.
export const LISTING_DESCRIPTION_MAX = 500;
export const listingDescription = (info, payOn) => `${info.description} Paid per call in USDC on ${payOn}. ${CHARGE_RULE}`;
export function unpaidBody(id, info, { baseUrl, exampleOutput, typicalLatencyMs } = {}) {
  const example = exampleInputFor(info);
  const url = `${baseUrl}/call/${id}`;
  return {
    schemaVersion: BODY_SCHEMA_VERSION,
    service: id,
    name: info.title,
    returns: info.result,
    input: {
      method: "GET",
      url,
      schema: inputSchemaFor(info),
      ...(hasExampleInput(info) ? { example, exampleUrl: `${url}?${new URLSearchParams(example)}` } : {}),
    },
    output: { mimeType: "application/json", schema: RESPONSE_SCHEMA(info), ...(exampleOutput ? { example: exampleOutput } : {}) },
    ...(Number.isFinite(typicalLatencyMs) ? { typicalLatencyMs: Math.round(typicalLatencyMs) } : {}),
    charge: CHARGE_RULE,
    payment: "x402: the offer is in the PAYMENT-REQUIRED header of this response.",
  };
}

// A catalog accepts a declaration only when its example input satisfies its own schema, so a service
// with a required parameter and no example for it cannot be declared (it is still sold and described
// in /openapi.json and /llms.txt).
export const hasExampleInput = (info) => Object.values(info.params).every((p) => !p.required || p.example !== undefined);

// The required parameters a call is missing (empty counts as missing).
export const missingParams = (info, query) =>
  Object.entries(info.params).filter(([name, p]) => p.required && !String(query?.[name] ?? "").trim()).map(([name]) => name);

const usd = (price) => Number(String(price).replace("$", "")).toFixed(6);

// OpenAPI 3.1 document in the form x402scan registers a server from. `prices`: id → "$0.04" (the
// price now; it follows the KAS rate, so each operation declares a range). `payOn`: "Base", …
export function openapiDocument({ baseUrl, prices, payOn, version = "1.0.0" }) {
  const paths = {};
  for (const [id, info] of Object.entries(SERVICE_INFO)) {
    if (!prices[id]) continue;
    const min = usd(prices[id]);
    paths[`/call/${id}`] = {
      get: {
        operationId: id,
        summary: info.title,
        description: info.description,
        tags: info.tags,
        "x-payment-info": {
          price: { mode: "dynamic", currency: "USD", min, max: (Number(min) * 2).toFixed(6) },
          protocols: [{ x402: {} }],
        },
        parameters: Object.entries(info.params).map(([name, p]) => ({
          name, in: "query", required: !!p.required, description: p.description, schema: { type: "string" }, ...(p.example !== undefined ? { example: p.example } : {}),
        })),
        responses: {
          200: { description: "The service's result and the receipt of the Kaspa payment", content: { "application/json": { schema: RESPONSE_SCHEMA(info) } } },
          402: { description: "Payment Required. With a payment that was refused, an error body", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          409: { description: "This payment was already used by an earlier request (`payment_already_used`); see `charged`. Not served", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          "4XX": { description: "Refused; see `code` and `charged`", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          "5XX": { description: "Not available or failed; see `code`, `charged` and `retryAfterSeconds`", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Kaspa x402 Router",
      version,
      description: `Kaspa analysis and research services, paid per call in USDC on ${payOn}. The router pays the Kaspa-side service in KAS and returns its result with a receipt of that payment.`,
      "x-guidance": `Each service is one GET: /call/<service> with its parameter in the query, e.g. /call/ask?q=<question> or /call/research?asset=krc20:<TICKER>. An unpaid request answers 402 with the price in USDC on ${payOn}; pay with any x402 v2 client and repeat the request. You are charged only when the service answers. Prices follow the KAS price and are listed at /.`,
    },
    servers: [{ url: baseUrl }],
    components: { schemas: { Error: ERROR_SCHEMA, Status: STATUS_SCHEMA } },
    paths: {
      ...paths,
      "/": { get: { operationId: "index", summary: "Services, current prices and limits", security: [], responses: { 200: { description: "JSON" } } } },
      "/health": { get: { operationId: "health", summary: "Health check", security: [], responses: { 200: { description: "JSON" } } } },
      "/status": { get: { operationId: "status", summary: "Whether each service is taking calls now, and its typical latency. Free; cached for 30 s", security: [],
        responses: { 200: { description: "JSON", content: { "application/json": { schema: { $ref: "#/components/schemas/Status" } } } } } } },
    },
  };
}

// The body of /status (server.mjs statusBody).
export const STATUS_SCHEMA = {
  type: "object",
  properties: {
    now: { type: "string", format: "date-time", description: "When this answer was made (it is cached for up to 30 s)" },
    quoting: { type: "boolean", description: "Whether the router has a usable KAS-USD rate; without one nothing is sold" },
    services: { type: "object", additionalProperties: { type: "object", properties: {
      ready: { type: ["boolean", "null"], description: "Whether the service would be offered for payment now; null when its gateway has not been checked recently" },
      reason: { type: "string", description: "Why it is not ready" },
      typicalLatencyMs: { type: ["integer", "null"], description: "Median time to answer over the operator's recent paid calls; null without enough of them" },
      checkedAt: { type: ["string", "null"], format: "date-time", description: "When the service's gateway was last asked whether it is offering" },
    } } },
  },
};

// What bare /call answers (410 Gone): where each service lives now.
export function goneAnswer(baseUrl) {
  return {
    ok: false,
    error: "this resource is gone: each service has its own address — you were not charged",
    ...outcome("gone"),
    services: Object.fromEntries(Object.entries(SERVICE_INFO).map(([id, info]) => [id, { url: `${baseUrl}/call/${id}`, title: info.title }])),
    see: `${baseUrl}/openapi.json`,
  };
}

export function llmsTxt({ baseUrl, prices, payOn }) {
  const lines = [
    "# Kaspa x402 Router",
    "",
    `> Kaspa analysis and research services, paid per call in USDC on ${payOn} with the x402 protocol (v2). No account and no API key.`,
    "",
    "Call a service with GET. Without payment the answer is 402 and states the price; pay with an x402 client and repeat the request. You are charged only when the service answers.",
    "",
    "## Services",
    "",
  ];
  for (const [id, info] of Object.entries(SERVICE_INFO)) {
    if (!prices[id]) continue;
    const q = Object.entries(info.params).map(([name, p]) => `${name}=<${p.description}>`).join("&");
    lines.push(`- [${info.title}](${baseUrl}/call/${id}): ${info.description} Price now: ${prices[id]}. \`GET ${baseUrl}/call/${id}?${q}\``);
  }
  lines.push("", "## When a call is refused or fails", "",
    "Every refusal and failure answers JSON with `code`, `charged` (true, false or \"unknown\"), `retryable` and `retryAfterSeconds`, beside the words in `error`. `charged` is false only when certain.", "",
    "| code | charged | retryable | retry after (s) | meaning |", "|---|---|---|---|---|", ...outcomeLines());
  lines.push("", "## Machine-readable", "", `- [OpenAPI](${baseUrl}/openapi.json)`, `- [Prices and limits](${baseUrl}/)`, `- [Status: which services are taking calls now](${baseUrl}/status)`, "");
  return lines.join("\n");
}
