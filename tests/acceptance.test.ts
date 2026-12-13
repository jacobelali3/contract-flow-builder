import assert from "node:assert/strict";
import test from "node:test";
import { rebuild } from "../lib/domain/derive";
import { emptySnapshot, type Flow, type Operation } from "../lib/domain/model";
import { validateSnapshotStructure } from "../lib/domain/operations";

function operation(id: string): Operation {
  return {
    id, componentId: `${id}-component`, name: id, inputs: [],
    outputs: [{ id: `${id}-result`, name: "result", type: "string", required: true, nullable: false }],
  };
}

function relay(operation: Operation, provider: Operation): Flow {
  const call = `${operation.id}-call`;
  const output = `${operation.id}-output`;
  return {
    id: `${operation.id}-flow`, operationId: operation.id,
    nodes: [{ id: call, kind: "call", providerOperationId: provider.id }, { id: output, kind: "output" }],
    edges: [{ id: `${operation.id}-edge`, sourceNodeId: call, targetNodeId: output }],
    bindings: [{
      id: `${operation.id}-binding`, source: { nodeId: call, fieldId: provider.outputs[0].id },
      target: { nodeId: output, fieldId: operation.outputs[0].id },
    }],
  };
}

function reciprocalSnapshot() {
  const left = operation("left");
  const right = operation("right");
  return {
    ...emptySnapshot("reciprocal"),
    components: [left, right].map(({ componentId, name }) => ({ id: componentId, name })),
    operations: [left, right], flows: [relay(left, right), relay(right, left)],
  };
}

test("reciprocal calls cannot prove required outputs without a declared source (V07)", () => {
  const snapshot = reciprocalSnapshot();
  validateSnapshotStructure(snapshot);
  const preview = rebuild(snapshot);
  assert.equal(preview.eligible, false);
  assert.ok(preview.diagnostics.some(({ entityId, code }) => entityId === "left-output" && code === "SOURCE_MISSING"));
  assert.ok(preview.diagnostics.some(({ entityId, code }) => entityId === "right-output" && code === "SOURCE_MISSING"));
  assert.equal(preview.diagnostics.some(({ code }) => code === "CONTROL_CYCLE"), false);
});

test("reciprocal component dependencies preserve outputs grounded in request inputs", () => {
  const snapshot = reciprocalSnapshot();
  for (const operation of snapshot.operations) {
    operation.inputs.push({ ...operation.outputs[0], id: `${operation.id}-request`, name: "request" });
  }
  for (const flow of snapshot.flows) {
    const [call, output] = flow.nodes;
    assert.equal(call.kind, "call");
    const owner = snapshot.operations.find(({ id }) => id === flow.operationId)!;
    const provider = snapshot.operations.find(({ id }) => id === call.providerOperationId)!;
    const input = `${owner.id}-input`;
    const source = { nodeId: input, fieldId: owner.inputs[0].id };
    flow.nodes.push({ id: input, kind: "input" });
    flow.edges.push({ id: `${owner.id}-entry`, sourceNodeId: input, targetNodeId: call.id });
    flow.bindings = [
      { id: `${owner.id}-request-mapping`, source, target: { nodeId: call.id, fieldId: provider.inputs[0].id } },
      { id: `${owner.id}-response-mapping`, source, target: { nodeId: output.id, fieldId: owner.outputs[0].id } },
    ];
  }
  validateSnapshotStructure(snapshot);
  const preview = rebuild(snapshot);
  assert.equal(preview.eligible, true);
  assert.deepEqual(preview.diagnostics, []);
});
