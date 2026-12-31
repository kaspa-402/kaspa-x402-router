import test from "node:test";
import assert from "node:assert/strict";
import { SERVICE_INFO, openapiDocument, llmsTxt, inputSchemaFor, exampleInputFor, hasExampleInput, missingParams, RESPONSE_SCHEMA, goneAnswer, unpaidBody, CHARGE_RULE, listingDescription, LISTING_DESCRIPTION_MAX } from "../src/catalog.mjs";
import { OUTPUT_EXAMPLES } from "../src/output-examples.mjs";
import { declareDiscoveryExtension, validateDiscoveryExtension } from "@x402/extensions/bazaar";
import { SERVICES } from "../src/services.mjs";

const prices = { ask: "$0.04", research: "$0.12", exposure: "$0.12", cluster: "$0.18", ghost: "$0.12", redteam: "$0.24", reserve: "$0.18" };

test("every service the router sells is described, and nothing else", () => {
  assert.deepEqual(Object.keys(SERVICE_INFO).sort(), Object.keys(SERVICES).sort());
  for (const [id, info] of Object.entries(SERVICE_INFO)) {
    assert.ok(info.title.length > 5 && info.description.length > 60, id);
    assert.ok(Object.values(info.params).some((p) => p.required), `${id} has a required parameter`);
    assert.ok(!/router pays|x402 exact/i.test(info.description), `${id}: says what the buyer gets, not how it is paid`);
  }
});

test("ownership is stated as likely, with its evidence and its limit, never as proven", () => {
  for (const id of ["exposure", "cluster"]) {
    const d = SERVICE_INFO[id].description;
    assert.doesNotMatch(d, /provabl|proven/i, id);
    assert.match(d, /likely controlled by the same owner/, id);
    assert.match(d, /spent together/, id);
    assert.match(d, /can be wrong where several parties fund one transaction/, id);
  }
  // every address used as an example input is the throwaway wallet made for the examples
  const THROWAWAY = "kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77";
  for (const a of JSON.stringify(SERVICE_INFO).match(/kaspa(?:test)?:[a-z0-9]{20,}/g) ?? []) assert.equal(a, THROWAWAY);
});

test("a service is declared to the catalogs only with an example input, and every declaration is valid", () => {
  // reserve has no example: an ordinary address is not a covenant
  assert.deepEqual(Object.keys(SERVICE_INFO).filter((id) => !hasExampleInput(SERVICE_INFO[id])), ["reserve"]);
  assert.deepEqual(exampleInputFor(SERVICE_INFO.reserve), {});
  for (const [id, info] of Object.entries(SERVICE_INFO)) {
    if (!hasExampleInput(info)) continue;
    const ext = declareDiscoveryExtension({ method: "GET", input: exampleInputFor(info), inputSchema: inputSchemaFor(info) }).bazaar;
    assert.deepEqual(validateDiscoveryExtension(ext), { valid: true }, id);
  }
  // it is still described where a declaration is not needed
  const doc = openapiDocument({ baseUrl: "https://example.org", prices: { reserve: "$0.18" }, payOn: "Base" });
  assert.ok(!("example" in doc.paths["/call/reserve"].get.parameters[0]));
});

test("the fund trace example shows what was sent to the address, and the cluster example claims no control", async () => {
  const { OUTPUT_EXAMPLES: ex } = await import("../src/output-examples.mjs");
  const g = ex.ghost.result;
  assert.deepEqual(g.topSources.map((s) => s.amountKas), [2.5, 0.4986]);   // the funder's coin was 6 KAS; it sent 2.5 here
  assert.deepEqual(g.topDestinations.map((d) => d.amountKas), [0.5]);
  assert.ok(Math.abs(g.receivedKas - g.sentKas - g.feesKas - 2.49481) < 1e-4, "received - sent - fees is the balance");
  assert.ok(!("totalControlledKas" in ex.cluster.result) && ex.cluster.result.totalHeldKas === 3.29);
  assert.match(ex.exposure.result.findings[0].detail, /likely controlled by the same owner.*evidence, not proof/);
  // one definition of counterparty in both reports, stated in the answer, and the same count for the same wallet
  assert.equal(ex.exposure.result.signals.counterparties, g.distinctCounterparties);
  assert.equal(ex.exposure.result.signals.counterpartyDefinition, g.counterpartyDefinition);
  assert.match(g.counterpartyDefinition, /sent KAS to this address or received KAS from it/);
});

test("bare /call is gone and says where each service is", () => {
  const a = goneAnswer("https://example.org");
  assert.equal(a.ok, false);
  assert.match(a.error, /gone.*you were not charged/);
  assert.deepEqual(Object.keys(a.services).sort(), Object.keys(SERVICES).sort());
  assert.equal(a.services.ask.url, "https://example.org/call/ask");
  assert.equal(a.see, "https://example.org/openapi.json");
});

test("every name fits the catalogs' limit and carries the operator's brand, not the project's name", async () => {
  const { isValidServiceName } = await import("@x402/extensions/bazaar");
  const names = Object.fromEntries(Object.entries(SERVICE_INFO).map(([id, info]) => [id, info.title]));
  assert.deepEqual(names, { ask: "k402 Ask", research: "k402 Token risk", exposure: "k402 Exposure", cluster: "k402 Cluster", ghost: "k402 Fund trace", redteam: "k402 Script review", reserve: "k402 Reserve statement" });
  for (const [id, name] of Object.entries(names)) {
    assert.ok(name.length <= 32, `${id}: "${name}" is ${name.length} characters; a catalog drops a name over 32`);
    assert.ok(isValidServiceName(name), `${id}: the catalog would drop "${name}"`);
    assert.match(name, /^k402 /, id);
  }
  // the limit is the catalog's own: one character over and the name is gone (as "Kaspa address traceability report" was)
  assert.equal(isValidServiceName("x".repeat(32)), true);
  assert.equal(isValidServiceName("x".repeat(33)), false);
});

test("input schema, example and missing parameters", () => {
  assert.deepEqual(inputSchemaFor(SERVICE_INFO.ask).required, ["q"]);
  assert.equal(typeof exampleInputFor(SERVICE_INFO.research).asset, "string");
  assert.deepEqual(missingParams(SERVICE_INFO.ask, {}), ["q"]);
  assert.deepEqual(missingParams(SERVICE_INFO.ask, { q: "  " }), ["q"]);
  assert.deepEqual(missingParams(SERVICE_INFO.ask, { q: "why" }), []);
  assert.deepEqual(RESPONSE_SCHEMA(SERVICE_INFO.ask).required, ["ok", "result"]);
});

test("openapi: what x402scan asks for", () => {
  const doc = openapiDocument({ baseUrl: "https://example.org", prices, payOn: "Base" });
  assert.equal(doc.openapi, "3.1.0");
  for (const k of ["title", "version", "x-guidance"]) assert.ok(doc.info[k], k);
  for (const id of Object.keys(prices)) {
    const op = doc.paths[`/call/${id}`].get;
    assert.ok(op.responses[402], `${id} declares 402`);
    assert.deepEqual(op["x-payment-info"].protocols, [{ x402: {} }]);
    assert.equal(op["x-payment-info"].price.mode, "dynamic");
    assert.equal(op["x-payment-info"].price.currency, "USD");
    assert.ok(op.parameters.length >= 1 && op.responses[200].content["application/json"].schema, `${id} has input and output schemas`);
  }
  assert.deepEqual(doc.paths["/call/ask"].get["x-payment-info"].price, { mode: "dynamic", currency: "USD", min: "0.040000", max: "0.080000" });
  // free endpoints are marked so the scanner does not probe them
  assert.deepEqual(doc.paths["/health"].get.security, []);
  assert.deepEqual(doc.paths["/"].get.security, []);
});

test("openapi and llms.txt leave out a service without a price", () => {
  const some = { ask: "$0.04" };
  assert.deepEqual(Object.keys(openapiDocument({ baseUrl: "https://example.org", prices: some, payOn: "Base" }).paths), ["/call/ask", "/", "/health", "/status"]);
  const txt = llmsTxt({ baseUrl: "https://example.org", prices: some, payOn: "Base" });
  assert.match(txt, /https:\/\/example\.org\/call\/ask/);
  assert.doesNotMatch(txt, /call\/research/);
});

test("output examples are for known services and carry a real Kaspa payment", async () => {
  const { OUTPUT_EXAMPLES } = await import("../src/output-examples.mjs");
  for (const [id, ex] of Object.entries(OUTPUT_EXAMPLES)) {
    assert.ok(SERVICE_INFO[id], id);
    assert.equal(ex.service, id);
    assert.match(ex.kaspaSettlement.txid, /^[0-9a-f]{64}$/);
    assert.ok(ex.result && !JSON.stringify(ex).includes("…"), `${id}: no placeholder`);
    // no address but the throwaway wallets made for the examples (subject, second, funder, counterparty)
    const OURS = ["kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77", "kaspa:qq4dy8aj7m5ck0ll36lph9mlaseaw4vq5y0emgwsumhpk2vrtrhjg0tuxx3n2",
      "kaspa:qzwg2chk6d03plrh6dtn4l4tmelrjm3aah3f40vzaqzdsv7d3eu9zsynlhj7m", "kaspa:qrdwc5vrqtmus732cl45u4d22wuvrdjswc938ltpmhc0l7sapgpqsfv96gh0a"];
    for (const a of JSON.stringify(ex).match(/kaspa(?:test)?:[a-z0-9]{20,}/g) ?? []) assert.ok(OURS.includes(a), `${id}: names ${a}`);
    assert.ok(!("summary" in (ex.result.assessment ?? {})), `${id}: no model-written summary`);
    assert.doesNotMatch(JSON.stringify(ex), /provabl/i, `${id}: claims proof of ownership`);
    // the example answer is the answer to the example input (catalogs ask for exactly this)
    const input = Object.values(exampleInputFor(SERVICE_INFO[id]))[0];
    // no example is a risk report on anyone else's asset: a token example needs a token of ours
    const OUR_TOKENS = []; // tickers of the operator's own tokens; none yet
    if (id === "research") assert.ok(OUR_TOKENS.includes(ex.result.asset?.ticker), `research example is about ${ex.result.asset?.ticker}, not a token of ours`);
    const subject = { research: `krc20:${ex.result.asset?.ticker}`, ghost: ex.result.address, cluster: ex.result.seed, exposure: ex.result.address, redteam: input }[id];
    assert.equal(subject, input, `${id}: example output is not for the example input`);
  }
});

test("the unpaid 402 body: what the call returns, how to call it, a real example, and the charge rule", () => {
  const baseUrl = "https://router.example";
  for (const [id, info] of Object.entries(SERVICE_INFO)) {
    const b = unpaidBody(id, info, { baseUrl, exampleOutput: OUTPUT_EXAMPLES[id], typicalLatencyMs: id === "ask" ? 4200.4 : undefined });
    assert.equal(b.schemaVersion, "1", id);
    assert.equal(b.service, id);
    assert.equal(b.name, info.title);
    assert.equal(b.returns, info.result);
    assert.equal(b.charge, CHARGE_RULE);
    assert.equal(b.charge, "You are charged only when the service answers and your connection is still open to receive it.");
    assert.deepEqual(b.input.schema, inputSchemaFor(info), id);
    assert.equal(b.input.url, `${baseUrl}/call/${id}`);
    assert.deepEqual(b.output.schema, RESPONSE_SCHEMA(info), id);
    // an example input only where the service has one, and then a URL that can be called as it stands
    if (hasExampleInput(info)) {
      const u = new URL(b.input.exampleUrl);
      assert.equal(u.pathname, `/call/${id}`);
      assert.deepEqual(Object.fromEntries(u.searchParams), exampleInputFor(info), id);
    } else assert.ok(!("example" in b.input) && !("exampleUrl" in b.input), id);
    // the example output is the captured one or absent; a latency only where one was measured
    assert.deepEqual(b.output.example, OUTPUT_EXAMPLES[id], id);
    assert.equal(b.typicalLatencyMs, id === "ask" ? 4200 : undefined, id);
    // machine-readable: survives JSON, and carries nothing of the offer (that stays in the header)
    assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(b)));
    assert.ok(!("accepts" in b) && !("x402Version" in b), id);
    // examples are about the throwaway wallet only
    const THROWAWAY = /kaspa:qrr43z2283zrrsy5tvfmjka2j6xzggvzn5nrvq89lys5mutpf0kuzf9zufv77/;
    if (b.input.example && JSON.stringify(b.input.example).includes("kaspa:")) assert.match(JSON.stringify(b.input.example), THROWAWAY, id);
  }
});

test("the address examples can be checked: a version, where the chain stood, and the transactions behind each claim", () => {
  const txid = /^[0-9a-f]{64}$/;
  for (const id of ["exposure", "cluster", "ghost"]) {
    const ex = OUTPUT_EXAMPLES[id], r = ex.result;
    assert.equal(ex.schemaVersion, "1", id);
    assert.equal(r.schemaVersion, "1", id);
    assert.ok(Number.isInteger(r.readAt.daaScore) && r.readAt.daaScore > 0, id);
    assert.match(r.readAt.blockTime, /^\d{4}-\d\d-\d\dT/, id);
    assert.match(r.readAt.timestamp, /^\d{4}-\d\d-\d\dT/, id);
  }
  const e = OUTPUT_EXAMPLES.exposure.result;
  assert.match(e.exposureBasis, /judgement.*not proof/);
  for (const l of e.signals.linkedEvidence) { assert.ok(e.signals.linkedSample.includes(l.address)); assert.ok(l.txids.length && l.txids.every((t) => txid.test(t))); }
  for (const f of e.findings) assert.ok(Array.isArray(f.evidence) && f.evidence.every((t) => txid.test(t)));
  const c = OUTPUT_EXAMPLES.cluster.result;
  assert.match(c.entityBasis, /not a statement of ownership and not proof/);
  for (const m of c.members) assert.equal("linkedBy" in m, !m.isSeed, "every member but the seed says what ties it in");
  for (const m of c.members.filter((m) => !m.isSeed)) assert.ok(m.linkedBy.txids.every((t) => txid.test(t)) && c.members.some((x) => x.address === m.linkedBy.member));
  const g = OUTPUT_EXAMPLES.ghost.result;
  for (const row of [...g.topSources, ...g.topDestinations]) assert.ok(row.txids.length === row.txCount && row.txids.every((t) => txid.test(t)));
  // the declared answer schema names the version
  assert.equal(RESPONSE_SCHEMA(SERVICE_INFO.exposure).properties.schemaVersion.type, "string");
});

test("only the token report's result is at version 2, and its schema description says what changed", () => {
  for (const [id, info] of Object.entries(SERVICE_INFO)) {
    const d = RESPONSE_SCHEMA(info).properties.result.description;
    if (id === "research") {
      assert.equal(info.resultVersion, "2");
      assert.match(d, /schemaVersion is "2" since 2026-12-27/);
      assert.match(d, /top1Pct, top10Pct and top50Pct are shares of the supply that exists \(minted less burned\)/);
      assert.match(d, /priceUsd is the price in USD \(in "1" it carried the index's price, which is in KAS\)/);
      assert.match(d, /marketCapUsd is on the supply that exists/);
      assert.match(d, /fullyDilutedUsd \(price times maximum supply\)/);
      assert.match(d, /facts\.burned/);
      assert.match(d, /"not assessed"/);
      assert.match(unpaidBody(id, info, { baseUrl: "https://router.example" }).output.schema.properties.result.description, /schemaVersion is "2"/);
    } else {
      assert.equal(info.resultVersion, undefined, id);
      assert.doesNotMatch(d, /schemaVersion is "2"/, id);
    }
  }
  // the router's own answer stays at version 1
  assert.equal(RESPONSE_SCHEMA(SERVICE_INFO.research).properties.schemaVersion.type, "string");
});

test("the token report's example input is the operator's own token, and it declares no output example", () => {
  assert.deepEqual(exampleInputFor(SERVICE_INFO.research), { asset: "krc20:LITRA" });
  assert.equal(OUTPUT_EXAMPLES.research, undefined);
  const body = unpaidBody("research", SERVICE_INFO.research, { baseUrl: "https://router.example", exampleOutput: OUTPUT_EXAMPLES.research });
  assert.equal(body.input.exampleUrl, "https://router.example/call/research?asset=krc20%3ALITRA");
  assert.ok(!("example" in body.output));
  const ext = declareDiscoveryExtension({ method: "GET", input: exampleInputFor(SERVICE_INFO.research), inputSchema: inputSchemaFor(SERVICE_INFO.research) }).bazaar;
  assert.deepEqual(validateDiscoveryExtension(ext), { valid: true });
  assert.ok(!JSON.stringify(ext).includes("NACHO"));
});

test("a listing description ends with the networks and the charge rule, the same sentence as the unpaid body", () => {
  for (const [id, info] of Object.entries(SERVICE_INFO)) {
    const d = listingDescription(info, "Base, Polygon or Arbitrum");
    assert.ok(d.startsWith(info.description), id);
    assert.ok(d.endsWith(`Paid per call in USDC on Base, Polygon or Arbitrum. ${CHARGE_RULE}`), id);
    assert.doesNotMatch(d, /charged only when the service answers\./, id);
  }
});

test("every listing description fits the facilitator's limit with every network switched on", async () => {
  const { EXTRA_NETWORKS, payOnText } = await import("../src/accepts.mjs");
  const all = payOnText([{ network: "eip155:8453" }, ...Object.keys(EXTRA_NETWORKS).map((network) => ({ network }))]);
  assert.equal(all, "Base, Polygon or Arbitrum");
  for (const [id, info] of Object.entries(SERVICE_INFO)) {
    const n = listingDescription(info, all).length;
    assert.ok(n <= LISTING_DESCRIPTION_MAX, `${id}: its listing description is ${n} characters; the facilitator refuses a payment over ${LISTING_DESCRIPTION_MAX}, so the service could not be sold`);
  }
});
