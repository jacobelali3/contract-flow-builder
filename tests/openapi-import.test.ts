import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyOperations, DomainError, type EditOperation } from "../lib/domain/operations";
import { emptySnapshot } from "../lib/domain/model";
import { rebuild } from "../lib/domain/derive";
import { parseOpenApi } from "../lib/domain/openapi";

const yaml = readFileSync("examples/flight-booking/rewards-service.yaml", "utf8").replaceAll("\n", "\r\n");
const base = () => applyOperations(emptySnapshot("project"), [{ type: "component.create", component: { id: "rewards", name: "Rewards" } }]);
const imported = (definition = yaml, id = "contract"): EditOperation => ({
  type: "contract.importOpenApi", id, componentId: "rewards", ownership: "imported", definition,
});
const json = (changes: (document: ReturnType<typeof parseOpenApi>) => void) => {
  const document = parseOpenApi(yaml);
  changes(document);
  return JSON.stringify(document);
};

test("YAML imports operations and reference fields atomically, preserves bytes, and checks like JSON", () => {
  const snapshot = applyOperations(base(), [imported()]);
  const operation = snapshot.operations[0];
  assert.equal(snapshot.contracts[0].definition, yaml);
  assert.equal(snapshot.contracts[0].name, "Rewards Contract");
  assert.equal(snapshot.contracts[0].version, "1.0.0");
  assert.deepEqual(snapshot.contracts[0].operationIds, [operation.id]);
  assert.equal(operation.componentId, "rewards");
  assert.equal(operation.name, "Apply reward points");
  assert.equal(operation.path, "/redemptions");
  assert.deepEqual(operation.inputs.map(({ name, type, required, nullable }) => ({ name, type, required, nullable })), [
    { name: "memberId", type: "string", required: true, nullable: false },
    { name: "pointsToUse", type: "integer", required: true, nullable: false },
  ]);
  const fromJson = applyOperations(base(), [imported(JSON.stringify(parseOpenApi(yaml)))]);
  assert.deepEqual(fromJson.operations, snapshot.operations);
  assert.equal(rebuild(snapshot).eligible, true);
  assert.equal(rebuild(fromJson).eligible, true);
  assert.equal(snapshot.flows.length, 0, "Import must not fabricate service implementations");
});

test("two imports namespace identical operation IDs and never mutate imported or external originals", () => {
  const second = { ...imported(yaml, "other"), ownership: "external" } as EditOperation;
  const snapshot = applyOperations(base(), [imported(), second]);
  assert.equal(new Set(snapshot.operations.map(({ id }) => id)).size, 2);
  const edited = applyOperations(snapshot, [{ type: "operation.update", id: snapshot.operations[0].id,
    changes: { inputs: snapshot.operations[0].inputs.map((field) => ({ ...field, type: "boolean" })) } }]);
  const preview = rebuild(edited, snapshot);
  assert.equal(preview.eligible, false);
  assert.equal(preview.suggestions.length, 1);
  assert.ok(preview.candidate.contracts.every(({ definition }) => definition === yaml));
});

test("parameters, direction-specific fields, optional bodies and OpenAPI 3.1 nullability are extracted", () => {
  const doc = {
    openapi: "3.1.0", info: { title: "Parameters", version: "1" }, paths: {
      "/flights/{flightId}": {
        parameters: [{ name: "flightId", in: "path", required: true, schema: { type: "string" } },
          { name: "region", in: "query", required: true, schema: { type: "string" } }],
        post: {
          parameters: [{ name: "region", in: "query", required: false, schema: { type: ["string", "null"] } }],
          requestBody: { required: false, content: { "application/json": { schema: { $ref: "#/components/schemas/Details" } } } },
          responses: { "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/Details" } } } } },
        },
      },
    },
    components: { schemas: { Details: { type: "object", required: ["id", "secret", "label"], properties: {
      id: { type: "integer", readOnly: true }, secret: { type: "string", writeOnly: true }, label: { type: ["string", "null"] },
    } } } },
  };
  const snapshot = applyOperations(base(), [imported(JSON.stringify(doc))]);
  const operation = snapshot.operations[0];
  assert.deepEqual(operation.inputs.map(({ name }) => name), ["flightId", "label", "region", "secret"]);
  assert.deepEqual(operation.outputs.map(({ name }) => name), ["id", "label"]);
  assert.equal(operation.inputs.find(({ name }) => name === "label")?.required, false);
  assert.equal(operation.inputs.find(({ name }) => name === "region")?.nullable, true);
  assert.equal(rebuild(snapshot).eligible, true);
});

test("malformed YAML, duplicate keys, unsupported references and shapes fail without partial writes", () => {
  const cases = [
    "openapi: [broken", yaml + "\npaths: {}", "openapi: 2.0\npaths: {}", yaml.replace("type: integer", "type: !unsupported integer"),
    yaml.replace("'#/components/schemas/Request'", "'https://example.com/schema.json'"),
    yaml.replace("type: integer", "oneOf: [{ type: integer }, { type: string }]"),
    yaml.replace("type: integer", "$ref: '#/components/schemas/Missing'"),
    json((doc) => { doc.paths = { "/example": { post: { responses: { "200": { content: { "application/json": { schema: { type: "array", items: { type: "string" } } } } } } } } }; }),
  ];
  for (const definition of cases) {
    const snapshot = base();
    const before = structuredClone(snapshot);
    assert.throws(() => applyOperations(snapshot, [
      { type: "component.create", component: { id: "partial", name: "Must not persist" } }, imported(definition),
    ]), (error: unknown) => error instanceof DomainError && error.code === "OPENAPI_IMPORT_INVALID");
    assert.deepEqual(snapshot, before);
  }
});

test("different success response shapes and ambiguous parameter locations are not silently flattened", () => {
  const responses = json((doc) => { doc.paths = { "/example": { get: { responses: {
    "200": { content: { "application/json": { schema: { type: "object", properties: { value: { type: "string" } } } } } },
    "204": { description: "No content" },
  } } } }; });
  assert.throws(() => applyOperations(base(), [imported(responses)]), /multiple success responses/);
  const parameters = json((doc) => { doc.paths = { "/example": { get: {
    parameters: [{ name: "id", in: "query", schema: { type: "string" } }, { name: "id", in: "header", schema: { type: "string" } }],
    responses: { "204": { description: "No content" } },
  } } }; });
  assert.throws(() => applyOperations(base(), [imported(parameters)]), /more than one request location/);
});

test("the supplied flight system imports four contracts and rejects the original misindented booking response", () => {
  for (const [file, operation, inputs, outputs] of [
    ["booking-service", "createBooking", 3, 4], ["flight-service", "getFlightAvailability", 1, 5],
    ["payment-service", "processPayment", 4, 2], ["frequent-flyer-service", "awardPoints", 3, 3],
  ] as const) {
    const source = readFileSync(`examples/flight-booking-system/${file}.yaml`, "utf8");
    const snapshot = applyOperations(base(), [imported(source)]);
    assert.equal(snapshot.operations[0].name, operation);
    assert.equal(snapshot.operations[0].inputs.length, inputs);
    assert.equal(snapshot.operations[0].outputs.length, outputs);
    assert.equal(snapshot.contracts[0].definition, source);
    assert.equal(rebuild(snapshot).eligible, true);
  }
  const original = readFileSync("tests/fixtures/openapi/booking-service-invalid.yaml", "utf8");
  assert.throws(() => applyOperations(base(), [imported(original)]), /response indentation/);
});
