import assert from "node:assert/strict";
import test from "node:test";
import { rebuild } from "../lib/domain/derive";
import {
  emptySnapshot, previewSchema, type Contract, type Field, type Flow, type Operation, type ProjectSnapshot,
} from "../lib/domain/model";
import { validateSnapshotStructure } from "../lib/domain/operations";
import { parseAvro } from "../lib/domain/validate";

const field = (id: string, options: Partial<Field> = {}): Field => ({
  id, name: id, type: "string", required: true, nullable: false, ...options,
});

function operation(id: string, inputs: Field[] = [], outputs: Field[] = []): Operation {
  return { id, name: id, componentId: `component-${id}`, inputs, outputs };
}

function contract(op: Operation, overrides: Partial<Contract> = {}): Contract {
  return {
    id: `contract-${op.id}`, componentId: op.componentId, name: op.name, version: "1",
    operationIds: [op.id], format: "openapi", ownership: "generated", ...overrides,
  };
}

function snapshot(operations: Operation[], flows: Flow[] = [], contracts: Contract[] = []): ProjectSnapshot {
  return {
    ...emptySnapshot("project"),
    operations,
    components: operations.map((op) => ({ id: op.componentId, name: op.name })),
    flows,
    contracts,
  };
}

function callFlow(caller: Operation, provider: Operation, usedField: Field): Flow {
  const inputId = `input-${caller.id}`;
  const callId = `call-${caller.id}`;
  const outputId = `output-${caller.id}`;
  return {
    id: `flow-${caller.id}`, operationId: caller.id,
    nodes: [
      { id: inputId, kind: "input" },
      { id: callId, kind: "call", providerOperationId: provider.id },
      { id: outputId, kind: "output" },
    ],
    edges: [
      { id: `edge-${caller.id}-1`, sourceNodeId: inputId, targetNodeId: callId },
      { id: `edge-${caller.id}-2`, sourceNodeId: callId, targetNodeId: outputId },
    ],
    bindings: [{
      id: `binding-${caller.id}`,
      source: { nodeId: callId, fieldId: usedField.id },
      target: { nodeId: outputId, fieldId: caller.outputs[0].id },
    }],
  };
}

function outputProperties(preview: ReturnType<typeof rebuild>, op: Operation) {
  const definition = preview.candidate.contracts.find((item) => item.id === `contract-${op.id}`)?.definition;
  assert.ok(definition);
  const doc = JSON.parse(definition);
  return doc.paths[op.path ?? `/operations/${op.id}`][op.method ?? "post"].responses["200"]
    .content?.["application/json"].schema.properties ?? {};
}

test("validates Avro and round-trips unions, defaults and raw bytes (V05)", () => {
  const op = operation("archive");
  const draft = snapshot([op]);
  const valid = ' { "type": "record", "name": "Example", "fields": [\n{"name":"note","type":["null","string"],"default":null}\n]}\n';
  draft.schemas = [
    { id: "valid", componentId: op.componentId, version: "1", raw: valid },
    { id: "bad-json", componentId: op.componentId, version: "1", raw: "{" },
    { id: "bad-avro", componentId: op.componentId, version: "1", raw: valid.replace("default\":null", "default\":42") },
  ];
  const preview = rebuild(draft);
  previewSchema.parse(preview);
  assert.deepEqual(preview.candidate.schemas[0], { ...draft.schemas[0], name: "Example" });
  assert.deepEqual(preview.candidate.schemas.slice(1), draft.schemas.slice(1));
  assert.deepEqual(preview.diagnostics.map(({ code, entityId }) => [code, entityId]),
    [["AVRO_INVALID", "bad-avro"], ["AVRO_INVALID", "bad-json"]]);
  assert.equal(preview.eligible, false);
});

test("rebuilds generated response mappings deterministically regardless of layout (V06)", () => {
  const provider = operation("provider", [], [field("source", { nullable: true })]);
  const caller = operation("caller", [], [field("view", { nullable: true })]);
  const flow = callFlow(caller, provider, provider.outputs[0]);
  const draft = snapshot([provider, caller], [flow], [contract(provider), contract(caller)]);
  validateSnapshotStructure(draft);
  const initial = rebuild(draft);
  assert.equal(initial.eligible, true);
  assert.deepEqual(rebuild(draft), initial);
  assert.deepEqual(outputProperties(initial, caller).view.type, ["string", "null"]);
  const moved = structuredClone(initial.candidate);
  moved.layout.nodes[flow.nodes[1].id] = { x: 42, y: 50 };
  moved.flows[0].nodes.reverse();
  const movedPreview = rebuild(moved, initial.candidate);
  assert.deepEqual(movedPreview.diff, {
    components: [], operations: [], flows: [], contracts: [], schemas: [], references: [],
  });
  assert.deepEqual(movedPreview.impacts, []);
  assert.equal(draft.contracts[0].definition, undefined);
});

test("requires branch-complete output bindings without fabricating a field (V07)", () => {
  const provider = operation("catalog", [], [field("found")]);
  const caller = operation("lookup", [], [field("result")]);
  const flow: Flow = {
    id: "branches", operationId: caller.id,
    nodes: [
      { id: "entry", kind: "input" },
      { id: "if-available", kind: "condition" },
      { id: "positive", kind: "call", providerOperationId: provider.id },
      { id: "negative", kind: "call", providerOperationId: provider.id },
      { id: "join", kind: "merge" },
      { id: "return", kind: "output" },
    ],
    edges: [
      { id: "e1", sourceNodeId: "entry", targetNodeId: "if-available" },
      { id: "e2", sourceNodeId: "if-available", targetNodeId: "positive", branch: "true" },
      { id: "e3", sourceNodeId: "if-available", targetNodeId: "negative", branch: "false" },
      { id: "e4", sourceNodeId: "positive", targetNodeId: "join" },
      { id: "e5", sourceNodeId: "negative", targetNodeId: "join" },
      { id: "e6", sourceNodeId: "join", targetNodeId: "return" },
    ],
    bindings: [{
      id: "map-positive", source: { nodeId: "positive", fieldId: "found" },
      target: { nodeId: "return", fieldId: "result" },
    }],
  };
  const draft = snapshot([provider, caller], [flow], [contract(caller)]);
  validateSnapshotStructure(draft);
  const missing = rebuild(draft);
  assert.equal(missing.eligible, false);
  const finding = missing.diagnostics.find(({ code }) => code === "BRANCH_SOURCE_MISSING");
  assert.ok(finding?.trace?.some(({ nodeId }) => nodeId === "negative"));
  assert.deepEqual(outputProperties(missing, caller), {});
  flow.bindings.push({ ...flow.bindings[0], id: "map-negative", source: { nodeId: "negative", fieldId: "found" } });
  validateSnapshotStructure(draft);
  const complete = rebuild(draft);
  assert.equal(complete.eligible, true);
  assert.ok(outputProperties(complete, caller).result);
});

test("propagates unproven provider output to the caller without deriving either field", () => {
  const upstream = operation("upstream", [], [field("missing")]);
  const caller = operation("downstream", [], [field("public")]);
  const upstreamFlow: Flow = {
    id: "upstream-flow", operationId: upstream.id, nodes: [{ id: "upstream-out", kind: "output" }],
    edges: [], bindings: [],
  };
  const preview = rebuild(snapshot([upstream, caller], [upstreamFlow, callFlow(caller, upstream, upstream.outputs[0])], [
    contract(upstream), contract(caller),
  ]));
  assert.equal(preview.eligible, false);
  assert.deepEqual(outputProperties(preview, upstream), {});
  assert.deepEqual(outputProperties(preview, caller), {});
  assert.ok(preview.diagnostics.some(({ code, componentId }) => code === "SOURCE_MISSING" && componentId === caller.componentId));
});

test("traces a changed shared provider to incompatible, compatible and transitive callers (V08)", () => {
  const provider = operation("shared", [], [field("payload")]);
  const strict = operation("strict", [], [field("strict-out")]);
  const tolerant = operation("tolerant", [], [field("tolerant-out", { nullable: true })]);
  const downstream = operation("last", [], [field("last-out")]);
  const draft = snapshot([provider, strict, tolerant, downstream], [
    callFlow(strict, provider, provider.outputs[0]),
    callFlow(tolerant, provider, provider.outputs[0]),
    callFlow(downstream, strict, strict.outputs[0]),
  ], [contract(provider)]);
  const baseline = rebuild(draft).candidate;
  provider.outputs[0].nullable = true;
  const preview = rebuild(draft, baseline);
  const fromProvider = preview.impacts.filter(({ path }) => path[0].operationId === provider.id);
  assert.deepEqual(fromProvider.map(({ operationId, kind }) => [operationId, kind]), [
    ["strict", "incompatible"], ["tolerant", "potential"], ["last", "potential"],
  ]);
  assert.deepEqual(fromProvider.find(({ operationId }) => operationId === "last")?.path.map((step) => step.operationId),
    ["shared", "strict", "last"]);
  assert.equal(preview.eligible, false);
});

test("matches a compatible supplied OpenAPI shape and preserves imported and external text (V09)", () => {
  const op = { ...operation("get-product", [], [field("sku")]), method: "get" as const, path: "/products" };
  const providerDefinition = JSON.stringify({
    openapi: "3.0.3", info: { title: "Catalog server", version: "27" },
    paths: { "/products": { get: { operationId: "different-metadata", responses: { "200": {
      description: "OK", content: { "application/json": { schema: { $ref: "#/components/schemas/Product" } } },
    } } } } },
    components: { schemas: { Product: {
      type: "object", required: ["sku"], properties: { sku: { type: "string" }, warehouse: { type: "string" } },
    } } },
  }, null, 2);
  const external = contract(op, { ownership: "external", definition: providerDefinition });
  const imported = contract(op, { id: "imported", ownership: "imported", definition: providerDefinition });
  const consumer = operation("consumer", [], [field("display-sku")]);
  const draft = snapshot([op, consumer], [callFlow(consumer, op, op.outputs[0])], [external, imported]);
  const baseline = rebuild(draft);
  assert.equal(baseline.eligible, true);
  assert.deepEqual(baseline.suggestions, []);
  op.outputs[0].type = "integer";
  consumer.outputs[0].type = "integer";
  const incompatible = rebuild(draft, baseline.candidate);
  assert.equal(incompatible.eligible, false);
  assert.deepEqual(incompatible.candidate.contracts, [external, imported]);
  assert.deepEqual(incompatible.diagnostics.map(({ code }) => code), ["EXTERNAL_CONTRACT_INCOMPATIBLE", "IMPORTED_CONTRACT_MISMATCH"]);
  assert.deepEqual(incompatible.suggestions.map(({ contractId }) => contractId), ["imported"]);
  assert.match(incompatible.suggestions[0].definition, /"type":"integer"/);
});

test("emits valid generated Avro and identifies unsupported transforms and cycles separately", () => {
  const producer = operation("events", [field("event-name")], [field("count", { type: "integer", required: false })]);
  producer.inputs[0].name = "event_name";
  const base = snapshot([producer], [], [contract(producer, { format: "avro" })]);
  const definition = rebuild(base).candidate.contracts[0].definition;
  assert.ok(definition && parseAvro(definition).ok);
  const flow: Flow = {
    id: "event-flow", operationId: producer.id,
    nodes: [{ id: "eval", kind: "transform", transformation: "user-script" }, { id: "emit", kind: "output" }],
    edges: [{ id: "emit-edge", sourceNodeId: "eval", targetNodeId: "emit" }],
    bindings: [],
  };
  base.flows.push(flow);
  assert.ok(rebuild(base).diagnostics.some(({ code }) => code === "TRANSFORM_UNSUPPORTED"));
  flow.edges.push({ id: "loop", sourceNodeId: "emit", targetNodeId: "eval" });
  const cycle = rebuild(base).diagnostics.find(({ code }) => code === "CONTROL_CYCLE");
  assert.deepEqual(cycle?.trace?.map(({ nodeId }) => nodeId), ["emit", "eval", "emit"]);
});
