import test from "node:test";
import assert from "node:assert/strict";
import { SERVICE_INFO, openapiDocument, llmsTxt, inputSchemaFor, exampleInputFor, missingParams, RESPONSE_SCHEMA } from "../src/catalog.mjs";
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
  assert.deepEqual(Object.keys(openapiDocument({ baseUrl: "https://example.org", prices: some, payOn: "Base" }).paths), ["/call/ask", "/", "/health"]);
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
    // no address but the operator's own: the example address, and the content bot's wallet
    const OURS = ["kaspa:qpz2vgvlxhmyhmt22h538pjzmvvd52nuut80y5zulgpvyerlskvvwm7n4uk5a", "kaspa:qr0j5002l2kz9q2phmgk0p2ke2nxxelk3g9jf7yqdd5pwm26f4tyxmhw53c6e"];
    for (const a of JSON.stringify(ex).match(/kaspa(?:test)?:[a-z0-9]{20,}/g) ?? []) assert.ok(OURS.includes(a), `${id}: names ${a}`);
    assert.ok(!("summary" in (ex.result.assessment ?? {})), `${id}: no model-written summary`);
    // the example answer is the answer to the example input (catalogs ask for exactly this)
    const input = Object.values(exampleInputFor(SERVICE_INFO[id]))[0];
    // no example is a risk report on anyone else's asset: a token example needs a token of ours
    const OUR_TOKENS = []; // tickers of the operator's own tokens; none yet
    if (id === "research") assert.ok(OUR_TOKENS.includes(ex.result.asset?.ticker), `research example is about ${ex.result.asset?.ticker}, not a token of ours`);
    const subject = { research: `krc20:${ex.result.asset?.ticker}`, ghost: ex.result.address, cluster: ex.result.seed, exposure: ex.result.address, redteam: input }[id];
    assert.equal(subject, input, `${id}: example output is not for the example input`);
  }
});
