import assert from "node:assert/strict";
import test from "node:test";
import { emptySnapshot, type Field, type ProjectSnapshot } from "../lib/domain/model";
import { applyOperations } from "../lib/domain/operations";
import { rebuild } from "../lib/domain/derive";

function passthrough(): ProjectSnapshot {
  const field = (id: string): Field => ({ id, name: id, type: "string", required: true, nullable: false });
  return {
    ...emptySnapshot("edge-cases"),
    components: [{ id: "owner", name: "Processor" }],
    operations: [{ id: "process", componentId: "owner", name: "Process", inputs: [field("incoming")], outputs: [field("outgoing")] }],
    flows: [{ id: "flow", operationId: "process", nodes: [{ id: "input", kind: "input" }, { id: "output", kind: "output" }],
      edges: [{ id: "control", sourceNodeId: "input", targetNodeId: "output" }],
      bindings: [{ id: "mapping", source: { nodeId: "input", fieldId: "incoming" }, target: { nodeId: "output", fieldId: "outgoing" } }] }],
    contracts: [{ id: "api", componentId: "owner", name: "Processor API", version: "1", ownership: "generated", format: "openapi", operationIds: ["process"] }],
  };
}

test("nullable and optional sources require valid guards and fallbacks", () => {
  const draft = passthrough();
  draft.operations[0].inputs[0].nullable = true;
  assert.ok(rebuild(draft).diagnostics.some((d) => d.code === "NULLABILITY_MISMATCH"));
  draft.flows[0].bindings[0].guard = "non-null";
  assert.equal(rebuild(draft).eligible, false);
  draft.flows[0].bindings[0].fallback = "unknown";
  assert.equal(rebuild(draft).eligible, true);
  draft.flows[0].bindings[0].fallback = 42;
  assert.ok(rebuild(draft).diagnostics.some((d) => d.code === "FALLBACK_TYPE_MISMATCH"));
  draft.operations[0].inputs[0].nullable = false;
  draft.operations[0].inputs[0].required = false;
  delete draft.flows[0].bindings[0].guard;
  draft.flows[0].bindings[0].fallback = "unknown";
  assert.equal(rebuild(draft).eligible, true);
});

test("supported transformations preserve typed output lineage", () => {
  const draft = passthrough();
  draft.flows[0].nodes.splice(1, 0, { id: "trim", kind: "transform", transformation: "trim",
    inputs: [{ ...draft.operations[0].inputs[0], id: "trim-input" }],
    outputs: [{ ...draft.operations[0].outputs[0], id: "trim-output" }] });
  draft.flows[0].edges = [
    { id: "to-trim", sourceNodeId: "input", targetNodeId: "trim" },
    { id: "from-trim", sourceNodeId: "trim", targetNodeId: "output" },
  ];
  draft.flows[0].bindings = [
    { id: "before-trim", source: { nodeId: "input", fieldId: "incoming" }, target: { nodeId: "trim", fieldId: "trim-input" } },
    { id: "after-trim", source: { nodeId: "trim", fieldId: "trim-output" }, target: { nodeId: "output", fieldId: "outgoing" } },
  ];
  const preview = rebuild(draft);
  assert.equal(preview.eligible, true);
  assert.ok(preview.diff.contracts[0].evidence?.some((e) => e.nodeId === "trim"));
  draft.flows[0].bindings.shift();
  assert.equal(rebuild(draft).eligible, false);
  assert.ok(rebuild(draft).diagnostics.some((d) => d.code === "SOURCE_MISSING"));
});

test("referenced fields cannot disappear without an explicit mapping change", () => {
  const draft = passthrough();
  assert.throws(() => applyOperations(draft, [{ type: "operation.update", id: "process", changes: { inputs: [] } }]), /incoming/);
  assert.equal(draft.operations[0].inputs.length, 1);
  const revised = applyOperations(draft, [
    { type: "binding.remove", flowId: "flow", id: "mapping" },
    { type: "operation.update", id: "process", changes: { inputs: [] } },
  ]);
  assert.equal(rebuild(revised).eligible, false);
});


test("unresolved external request fields cannot be ignored as absent provider requirements", () => {
  const draft = passthrough();
  draft.operations[0].inputs = [];
  draft.operations[0].outputs = [];
  draft.flows = [];
  draft.contracts[0].ownership = "external";
  draft.contracts[0].definition = JSON.stringify({
    openapi: "3.1.0", info: { title: "Provider", version: "1" },
    paths: { "/operations/process": { post: {
      requestBody: { required: true, content: { "application/json": { schema: {
        type: "object", required: ["token"], properties: { token: { oneOf: [{ type: "string" }, { type: "integer" }] } },
      } } } }, responses: { "204": { description: "Done" } },
    } } },
  });
  const preview = rebuild(draft);
  assert.equal(preview.eligible, false);
  assert.ok(preview.diagnostics.some((finding) => finding.code === "CONTRACT_COMPATIBILITY_UNKNOWN"));
});
