import { z } from "zod";
import { importOpenApi, OpenApiImportError } from "./openapi";
import {
  avroSchema, bindingSchema, componentSchema, contractSchema, controlEdgeSchema,
  dependencyReferenceSchema, fieldSchema, flowNodeSchema, flowSchema, getNodePorts,
  idSchema, nameSchema, operationSchema, positionSchema, projectSnapshotSchema,
  type Flow, type ProjectSnapshot,
} from "./model";

const entityId = { id: idSchema };
const flowEntityId = { ...entityId, flowId: idSchema };
const nullableName = nameSchema.nullish();
const layoutTarget = z.enum(["component", "node"]);

export const editOperationSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("component.create"), component: componentSchema }),
  z.strictObject({ type: z.literal("component.update"), ...entityId, changes: componentSchema.pick({ name: true, responsibilities: true, constraints: true }).partial() }),
  z.strictObject({ type: z.literal("component.remove"), ...entityId }),
  z.strictObject({ type: z.literal("operation.create"), operation: operationSchema }),
  z.strictObject({ type: z.literal("operation.update"), ...entityId, changes: operationSchema.pick({ name: true, inputs: true, outputs: true }).partial().extend({
    method: operationSchema.shape.method.nullable(),
    path: operationSchema.shape.path.nullable(),
    flowId: idSchema.nullish(),
  }) }),
  z.strictObject({ type: z.literal("operation.remove"), ...entityId }),
  z.strictObject({ type: z.literal("flow.create"), flow: flowSchema }),
  z.strictObject({ type: z.literal("flow.update"), ...entityId, changes: z.strictObject({ name: nullableName }) }),
  z.strictObject({ type: z.literal("flow.remove"), ...entityId }),
  z.strictObject({ type: z.literal("contract.create"), contract: contractSchema }),
  z.strictObject({
    type: z.literal("contract.importOpenApi"), id: idSchema.max(100), componentId: idSchema,
    definition: z.string().min(1).max(1_000_000), name: nameSchema.optional(),
    ownership: z.enum(["imported", "external"]),
  }),
  z.strictObject({ type: z.literal("contract.update"), ...entityId, changes: contractSchema.pick({ name: true, version: true, operationIds: true }).partial().extend({ definition: contractSchema.shape.definition.nullable() }) }),
  z.strictObject({ type: z.literal("contract.remove"), ...entityId }),
  z.strictObject({ type: z.literal("schema.create"), schema: avroSchema }),
  z.strictObject({ type: z.literal("schema.update"), ...entityId, changes: avroSchema.pick({ version: true, raw: true }).partial().extend({
    name: nullableName, contractId: idSchema.nullish(), role: avroSchema.shape.role.nullable(),
  }) }),
  z.strictObject({ type: z.literal("schema.remove"), ...entityId }),
  z.strictObject({ type: z.literal("reference.create"), reference: dependencyReferenceSchema }),
  z.strictObject({ type: z.literal("reference.update"), ...entityId, changes: dependencyReferenceSchema.pick({ kind: true, targetId: true }).partial() }),
  z.strictObject({ type: z.literal("reference.remove"), ...entityId }),
  z.strictObject({ type: z.literal("node.create"), flowId: idSchema, node: flowNodeSchema }),
  z.strictObject({ type: z.literal("node.update"), ...flowEntityId, changes: z.strictObject({
    name: nullableName,
    providerOperationId: idSchema.optional(),
    transformation: nameSchema.optional(),
    inputs: z.array(fieldSchema).nullish(),
    outputs: z.array(fieldSchema).nullish(),
  }) }),
  z.strictObject({ type: z.literal("node.remove"), ...flowEntityId }),
  z.strictObject({ type: z.literal("edge.create"), flowId: idSchema, edge: controlEdgeSchema }),
  z.strictObject({ type: z.literal("edge.update"), ...flowEntityId, changes: controlEdgeSchema.pick({ sourceNodeId: true, targetNodeId: true }).partial().extend({ branch: controlEdgeSchema.shape.branch.nullable() }) }),
  z.strictObject({ type: z.literal("edge.remove"), ...flowEntityId }),
  z.strictObject({ type: z.literal("binding.create"), flowId: idSchema, binding: bindingSchema }),
  z.strictObject({ type: z.literal("binding.update"), ...flowEntityId, changes: bindingSchema.pick({ source: true, target: true, fallback: true }).partial().extend({ guard: bindingSchema.shape.guard.nullable(), clearFallback: z.boolean().optional() }) }),
  z.strictObject({ type: z.literal("binding.remove"), ...flowEntityId }),
  z.strictObject({ type: z.literal("layout.set"), ...entityId, kind: layoutTarget, position: positionSchema }),
  z.strictObject({ type: z.literal("layout.remove"), ...entityId, kind: layoutTarget }),
]);

export const editOperationsSchema = z.array(editOperationSchema).min(1).max(500);
export type EditOperation = z.infer<typeof editOperationSchema>;

export class DomainError extends Error {
  constructor(readonly code: string, message: string, readonly path?: string[]) {
    super(message);
    this.name = "DomainError";
  }
}

type Identified = { id: string };

function indexOf(items: Identified[], id: string) {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) throw new DomainError("NOT_FOUND", `No entity with ID ${id}`, [id]);
  return index;
}

function remove<T extends Identified>(items: T[], id: string): T {
  return items.splice(indexOf(items, id), 1)[0];
}

function update<T extends Identified>(items: T[], id: string, changes: object): T {
  const item = items[indexOf(items, id)];
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) Reflect.deleteProperty(item, key);
    else if (value !== undefined) Reflect.set(item, key, value);
  }
  return item;
}

function findFlow(snapshot: ProjectSnapshot, id: string): Flow {
  return snapshot.flows[indexOf(snapshot.flows, id)];
}

function applyEdit(snapshot: ProjectSnapshot, edit: EditOperation): void {
  switch (edit.type) {
    case "component.create": snapshot.components.push(edit.component); return;
    case "component.update": update(snapshot.components, edit.id, edit.changes); return;
    case "component.remove":
      remove(snapshot.components, edit.id);
      delete snapshot.layout.components[edit.id];
      return;
    case "operation.create": snapshot.operations.push(edit.operation); return;
    case "operation.update": update(snapshot.operations, edit.id, edit.changes); return;
    case "operation.remove": remove(snapshot.operations, edit.id); return;
    case "flow.create": snapshot.flows.push(edit.flow); return;
    case "flow.update": update(snapshot.flows, edit.id, edit.changes); return;
    case "flow.remove":
      for (const node of remove(snapshot.flows, edit.id).nodes) delete snapshot.layout.nodes[node.id];
      return;
    case "contract.importOpenApi": {
      try {
        const imported = importOpenApi(edit);
        snapshot.operations.push(...imported.operations);
        snapshot.contracts.push(imported.contract);
      } catch (error) {
        if (error instanceof OpenApiImportError) throw new DomainError("OPENAPI_IMPORT_INVALID", error.message, [edit.id, "definition"]);
        throw error;
      }
      return;
    }
    case "contract.create": {
      if (edit.contract.ownership === "generated" && edit.contract.definition !== undefined) {
        throw new DomainError("DERIVED_DEFINITION", "The definition of a generated contract comes from its operations", [edit.contract.id, "definition"]);
      }
      snapshot.contracts.push(edit.contract);
      return;
    }
    case "contract.update": {
      const contract = snapshot.contracts[indexOf(snapshot.contracts, edit.id)];
      if (contract.ownership === "generated" && edit.changes.definition !== undefined) {
        throw new DomainError("DERIVED_DEFINITION", "The definition of a generated contract comes from its operations", [edit.id, "definition"]);
      }
      update(snapshot.contracts, edit.id, edit.changes);
      return;
    }
    case "contract.remove": remove(snapshot.contracts, edit.id); return;
    case "schema.create": snapshot.schemas.push(edit.schema); return;
    case "schema.update": update(snapshot.schemas, edit.id, edit.changes); return;
    case "schema.remove": remove(snapshot.schemas, edit.id); return;
    case "reference.create": snapshot.references.push(edit.reference); return;
    case "reference.update": update(snapshot.references, edit.id, edit.changes); return;
    case "reference.remove": remove(snapshot.references, edit.id); return;
    case "node.create": findFlow(snapshot, edit.flowId).nodes.push(edit.node); return;
    case "node.update": update(findFlow(snapshot, edit.flowId).nodes, edit.id, edit.changes); return;
    case "node.remove":
      remove(findFlow(snapshot, edit.flowId).nodes, edit.id);
      delete snapshot.layout.nodes[edit.id];
      return;
    case "edge.create": findFlow(snapshot, edit.flowId).edges.push(edit.edge); return;
    case "edge.update": update(findFlow(snapshot, edit.flowId).edges, edit.id, edit.changes); return;
    case "edge.remove": remove(findFlow(snapshot, edit.flowId).edges, edit.id); return;
    case "binding.create": findFlow(snapshot, edit.flowId).bindings.push(edit.binding); return;
    case "binding.update": {
      const { fallback, clearFallback, ...changes } = edit.changes;
      if (clearFallback && fallback !== undefined) {
        throw new DomainError("INVALID_STRUCTURE", "Specify a fallback or clear it in one edit", [edit.flowId, edit.id, "fallback"]);
      }
      const binding = update(findFlow(snapshot, edit.flowId).bindings, edit.id, changes);
      if (clearFallback) delete binding.fallback;
      if (fallback !== undefined) binding.fallback = fallback;
      return;
    }
    case "binding.remove": remove(findFlow(snapshot, edit.flowId).bindings, edit.id); return;
    case "layout.set":
      snapshot.layout[edit.kind === "component" ? "components" : "nodes"][edit.id] = edit.position;
      return;
    case "layout.remove":
      delete snapshot.layout[edit.kind === "component" ? "components" : "nodes"][edit.id];
      return;
  }
}

type Identity = { kind: string; ownerId?: string };

function collectIdentities(snapshot: ProjectSnapshot): Map<string, Identity> {
  const identities = new Map<string, Identity>();
  function register(id: string, kind: string, ownerId?: string): void {
    if (identities.has(id)) throw new DomainError("DUPLICATE_ID", `The ID ${id} is already in use`, [id]);
    identities.set(id, { kind, ownerId });
  }

  for (const component of snapshot.components) register(component.id, "component");
  for (const operation of snapshot.operations) {
    register(operation.id, "operation", operation.componentId);
    for (const field of operation.inputs) register(field.id, "operation input field", operation.id);
    for (const field of operation.outputs) register(field.id, "operation output field", operation.id);
  }
  for (const contract of snapshot.contracts) register(contract.id, `${contract.ownership} ${contract.format} contract`, contract.componentId);
  for (const schema of snapshot.schemas) register(schema.id, "schema", schema.componentId);
  for (const reference of snapshot.references) register(reference.id, "reference", reference.consumerOperationId);
  for (const flow of snapshot.flows) {
    register(flow.id, "flow", flow.operationId);
    for (const node of flow.nodes) {
      register(node.id, `${node.kind} node`, flow.id);
      if (node.kind !== "transform") continue;
      for (const field of node.inputs ?? []) register(field.id, "transform input field", node.id);
      for (const field of node.outputs ?? []) register(field.id, "transform output field", node.id);
    }
    for (const edge of flow.edges) register(edge.id, "edge", flow.id);
    for (const binding of flow.bindings) register(binding.id, "binding", flow.id);
  }
  return identities;
}

function assertUnique(values: string[], path: string[]): void {
  if (values.length !== new Set(values).size) {
    throw new DomainError("INVALID_STRUCTURE", "Duplicate names or references are not allowed in this list", path);
  }
}

function missing(id: string, path: string[]): never {
  throw new DomainError("BROKEN_REFERENCE", `No matching entity with ID ${id}`, path);
}

function ownerMismatch(path: string[]): never {
  throw new DomainError("OWNER_MISMATCH", "The referenced entity has another owner", path);
}

function indexById<T extends Identified>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

function validateReferences(snapshot: ProjectSnapshot, identities: Map<string, Identity>): void {
  const operations = indexById(snapshot.operations);
  const flows = indexById(snapshot.flows);
  const contracts = indexById(snapshot.contracts);
  const operationFields = new Set(snapshot.operations.flatMap((operation) => [...operation.inputs, ...operation.outputs].map((field) => field.id)));

  for (const operation of snapshot.operations) {
    if (identities.get(operation.componentId)?.kind !== "component") missing(operation.componentId, [operation.id, "componentId"]);
    assertUnique(operation.inputs.map((field) => field.name), [operation.id, "inputs"]);
    assertUnique(operation.outputs.map((field) => field.name), [operation.id, "outputs"]);
    if (operation.flowId) {
      const flow = flows.get(operation.flowId) ?? missing(operation.flowId, [operation.id, "flowId"]);
      if (flow.operationId !== operation.id) ownerMismatch([operation.id, "flowId"]);
    }
  }

  for (const contract of snapshot.contracts) {
    if (identities.get(contract.componentId)?.kind !== "component") missing(contract.componentId, [contract.id, "componentId"]);
    assertUnique(contract.operationIds, [contract.id, "operationIds"]);
    for (const id of contract.operationIds) {
      const operation = operations.get(id) ?? missing(id, [contract.id, "operationIds"]);
      if (operation.componentId !== contract.componentId) ownerMismatch([contract.id, "operationIds", id]);
    }
  }

  for (const schema of snapshot.schemas) {
    if (identities.get(schema.componentId)?.kind !== "component") missing(schema.componentId, [schema.id, "componentId"]);
    if (!schema.contractId) continue;
    const contract = contracts.get(schema.contractId) ?? missing(schema.contractId, [schema.id, "contractId"]);
    if (contract.componentId !== schema.componentId) ownerMismatch([schema.id, "contractId"]);
  }

  for (const reference of snapshot.references) {
    if (!operations.has(reference.consumerOperationId)) missing(reference.consumerOperationId, [reference.id, "consumerOperationId"]);
    const found = reference.kind === "contract" ? contracts.has(reference.targetId)
      : reference.kind === "schema" ? identities.get(reference.targetId)?.kind === "schema"
      : operationFields.has(reference.targetId);
    if (!found) missing(reference.targetId, [reference.id, "targetId"]);
  }

  assertUnique(snapshot.flows.map((flow) => flow.operationId), ["flows", "operationId"]);
  for (const flow of snapshot.flows) {
    const operation = operations.get(flow.operationId) ?? missing(flow.operationId, [flow.id, "operationId"]);
    const nodes = indexById(flow.nodes);
    for (const node of flow.nodes) {
      if (node.kind === "call" && !operations.has(node.providerOperationId)) missing(node.providerOperationId, [flow.id, node.id, "providerOperationId"]);
      if (node.kind !== "transform") continue;
      assertUnique((node.inputs ?? []).map((field) => field.name), [flow.id, node.id, "inputs"]);
      assertUnique((node.outputs ?? []).map((field) => field.name), [flow.id, node.id, "outputs"]);
    }
    for (const edge of flow.edges) {
      const source = nodes.get(edge.sourceNodeId) ?? missing(edge.sourceNodeId, [flow.id, edge.id, "sourceNodeId"]);
      if (!nodes.has(edge.targetNodeId)) missing(edge.targetNodeId, [flow.id, edge.id, "targetNodeId"]);
      if (edge.branch && source.kind !== "condition") {
        throw new DomainError("INVALID_STRUCTURE", "Only an edge leaving a condition can carry a branch label", [flow.id, edge.id, "branch"]);
      }
    }
    for (const binding of flow.bindings) {
      for (const direction of ["source", "target"] as const) {
        const port = binding[direction];
        const path = [flow.id, binding.id, direction];
        const node = nodes.get(port.nodeId) ?? missing(port.nodeId, [...path, "nodeId"]);
        if (!getNodePorts(node, operation, operations)[direction].some((field) => field.id === port.fieldId)) {
          missing(port.fieldId, [...path, "fieldId"]);
        }
      }
    }
  }

  for (const id of Object.keys(snapshot.layout.components)) {
    if (identities.get(id)?.kind !== "component") missing(id, ["layout", "components", id]);
  }
  for (const id of Object.keys(snapshot.layout.nodes)) {
    if (!identities.get(id)?.kind.endsWith(" node")) missing(id, ["layout", "nodes", id]);
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown, code: string): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new DomainError(code, issue.message, issue.path.map(String));
}

export function validateSnapshotStructure(snapshot: ProjectSnapshot): void {
  validateReferences(snapshot, collectIdentities(snapshot));
}

export function applyOperations(snapshot: ProjectSnapshot, operations: unknown): ProjectSnapshot {
  const edits = parse(editOperationsSchema, operations, "MALFORMED_BATCH");
  const candidate = parse(projectSnapshotSchema, snapshot, "INVALID_SNAPSHOT");
  const previous = collectIdentities(candidate);
  for (const edit of edits) applyEdit(candidate, edit);

  const result = parse(projectSnapshotSchema, candidate, "INVALID_STRUCTURE");
  const identities = collectIdentities(result);
  for (const [id, current] of identities) {
    const original = previous.get(id);
    if (original && (original.ownerId !== current.ownerId || original.kind !== current.kind)) ownerMismatch([id]);
  }
  validateReferences(result, identities);
  return result;
}
