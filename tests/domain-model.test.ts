import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyOperations, canonicalStringify, componentDetailSchema, DomainError, emptySnapshot,
  getComponentDetail, type EditOperation, type ProjectSnapshot,
} from "../lib/domain";

const rawAvro = '{\n  "type":"record", "name":"Message",\n  "fields":[{"name":"label","type":["null","string"],"default":null}]\n}\n';

function code(expected: string) {
  return (error: unknown) => error instanceof DomainError && error.code === expected;
}

function baseline() {
  return applyOperations(emptySnapshot("project"), [
    { type: "component.create", component: { id: "provider", name: "Provider" } },
    { type: "component.create", component: { id: "caller", name: "Caller" } },
    { type: "component.create", component: { id: "empty", name: "Empty" } },
    { type: "operation.create", operation: {
      id: "send", componentId: "provider", name: "Send", inputs: [],
      outputs: [{ id: "reply", name: "reply", type: "string", nullable: false, required: true }],
    } },
    { type: "operation.create", operation: {
      id: "receive", componentId: "caller", name: "Receive", inputs: [],
      outputs: [{ id: "result", name: "result", type: "string", nullable: false, required: true }],
      flowId: "flow",
    } },
    { type: "flow.create", flow: { id: "flow", operationId: "receive", nodes: [], edges: [], bindings: [] } },
    { type: "contract.create", contract: {
      id: "provider-api", name: "Provider API", componentId: "provider", version: "1.0.0",
      ownership: "generated", format: "openapi", operationIds: ["send"],
    } },
    { type: "schema.create", schema: { id: "standalone", componentId: "provider", version: "1", raw: rawAvro } },
  ] satisfies EditOperation[]);
}

const call: EditOperation = {
  type: "node.create", flowId: "flow", node: { id: "call", kind: "call", providerOperationId: "send" },
};
const output: EditOperation = { type: "node.create", flowId: "flow", node: { id: "output", kind: "output" } };
const mapping: EditOperation = {
  type: "binding.create", flowId: "flow", binding: {
    id: "mapping", source: { nodeId: "call", fieldId: "reply" }, target: { nodeId: "output", fieldId: "result" },
  },
};

test("inspect empty, owned, and consumed definitions by stable owner ID", () => {
  const snapshot = applyOperations(baseline(), [call, {
    type: "reference.create", reference: {
      id: "schema-use", consumerOperationId: "receive", kind: "schema", targetId: "standalone",
    },
  }, {
    type: "component.update", id: "provider", changes: { name: "Renamed provider" },
  }]);
  const caller = componentDetailSchema.parse(getComponentDetail(snapshot, "caller"));
  assert.equal(caller.contracts.length, 0);
  assert.equal(caller.schemas.length, 0);
  assert.equal(caller.consumed.length, 2);
  assert.ok(caller.consumed.every((entry) => entry.component.id === "provider"));
  assert.ok(caller.consumed.some((entry) => "call" in entry && entry.call.nodeId === "call" && entry.contract.id === "provider-api"));
  assert.ok(caller.consumed.some((entry) => "reference" in entry && entry.schema?.raw === rawAvro));

  const provider = componentDetailSchema.parse(getComponentDetail(snapshot, "provider"));
  assert.equal(provider.component.name, "Renamed provider");
  assert.equal(provider.contracts[0].componentId, "provider");
  assert.equal(provider.schemas[0].contractId, undefined);
  assert.equal(provider.schemas[0].raw, rawAvro);
  assert.deepEqual(getComponentDetail(snapshot, "empty"), {
    component: { id: "empty", name: "Empty" }, operations: [], contracts: [], schemas: [], consumed: [],
  });
});

test("reject foreign ownership and reparenting even in a remove and create batch", () => {
  const snapshot = baseline();
  assert.throws(() => applyOperations(snapshot, [{ type: "contract.update", id: "provider-api", changes: { operationIds: ["receive"] } }]), code("OWNER_MISMATCH"));
  assert.throws(() => applyOperations(snapshot, [{ type: "schema.update", id: "standalone", changes: { componentId: "caller" } }]), code("MALFORMED_BATCH"));
  assert.throws(() => applyOperations(snapshot, [
    { type: "schema.remove", id: "standalone" },
    { type: "schema.create", schema: { ...snapshot.schemas[0], componentId: "caller" } },
  ]), code("OWNER_MISMATCH"));
});

test("keep incomplete drafts and validate a completed batch without mutating its baseline", () => {
  const start = baseline();
  const incomplete = applyOperations(start, [call, output]);
  assert.equal(incomplete.flows[0].bindings.length, 0);
  assert.equal(start.flows[0].nodes.length, 0);
  const complete = applyOperations(incomplete, [mapping]);
  const before = canonicalStringify(complete);
  assert.throws(() => applyOperations(complete, [
    { type: "component.update", id: "caller", changes: { name: "Pending edit" } },
    { type: "node.remove", id: "call", flowId: "flow" },
  ]), code("BROKEN_REFERENCE"));
  assert.equal(canonicalStringify(complete), before);
  const removed = applyOperations(complete, [
    { type: "node.remove", id: "call", flowId: "flow" },
    { type: "binding.remove", id: "mapping", flowId: "flow" },
  ]);
  assert.deepEqual(removed.flows[0].nodes.map((node) => node.id), ["output"]);
});

test("keep layout separate and enforce port direction", () => {
  const snapshot = applyOperations(baseline(), [call, output, mapping]);
  const moved = applyOperations(snapshot, [{ type: "layout.set", kind: "node", id: "output", position: { x: 42, y: 34 } }]);
  assert.deepEqual({ ...moved, layout: snapshot.layout }, snapshot);
  assert.deepEqual(moved.layout.nodes.output, { x: 42, y: 34 });
  assert.throws(() => applyOperations(snapshot, [{
    type: "binding.update", flowId: "flow", id: "mapping", changes: { source: { nodeId: "output", fieldId: "result" } },
  }]), code("BROKEN_REFERENCE"));
});

test("preserve source text and prevent editing generated definitions directly", () => {
  const snapshot = baseline();
  const roundTrip = JSON.parse(canonicalStringify(snapshot)) as ProjectSnapshot;
  assert.equal(roundTrip.schemas[0].raw, rawAvro);
  assert.throws(() => applyOperations(snapshot, [{ type: "contract.update", id: "provider-api", changes: { definition: "{}" } }]), code("DERIVED_DEFINITION"));
  assert.throws(() => applyOperations(snapshot, [{ type: "component.create", component: { id: "flow", name: "Duplicate" } }]), code("DUPLICATE_ID"));
});
