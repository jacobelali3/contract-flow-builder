import { z } from "zod";

export const idSchema = z.string().max(160).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/, "Expected a stable ID");
export const nameSchema = z.string().max(400).refine((value) => value.trim().length > 0, "Name is required");
const descriptions = z.array(z.string().max(10_000));
const definitionText = z.string().max(1_000_000);

export const componentSchema = z.strictObject({
  id: idSchema,
  name: nameSchema,
  responsibilities: descriptions.optional(),
  constraints: descriptions.optional(),
});

export const fieldTypeSchema = z.enum(["string", "integer", "number", "boolean", "object", "array"]);
export const fieldSchema = z.strictObject({
  id: idSchema,
  name: nameSchema,
  type: fieldTypeSchema,
  required: z.boolean(),
  nullable: z.boolean(),
});

export const operationSchema = z.strictObject({
  id: idSchema,
  componentId: idSchema,
  name: nameSchema,
  method: z.enum(["get", "put", "post", "delete", "options", "head", "patch", "trace"]).optional(),
  path: z.string().max(2_000).startsWith("/").optional(),
  inputs: z.array(fieldSchema),
  outputs: z.array(fieldSchema),
  flowId: idSchema.optional(),
});

const nodeIdentity = { id: idSchema, name: nameSchema.optional() };
export const flowNodeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...nodeIdentity, kind: z.literal("input") }),
  z.strictObject({ ...nodeIdentity, kind: z.literal("call"), providerOperationId: idSchema }),
  z.strictObject({
    ...nodeIdentity,
    kind: z.literal("transform"),
    transformation: nameSchema,
    inputs: z.array(fieldSchema).optional(),
    outputs: z.array(fieldSchema).optional(),
  }),
  z.strictObject({ ...nodeIdentity, kind: z.literal("output") }),
  z.strictObject({ ...nodeIdentity, kind: z.literal("condition") }),
  z.strictObject({ ...nodeIdentity, kind: z.literal("merge") }),
]);

export const controlEdgeSchema = z.strictObject({
  id: idSchema,
  sourceNodeId: idSchema,
  targetNodeId: idSchema,
  branch: z.enum(["true", "false"]).optional(),
});

export const portSchema = z.strictObject({ nodeId: idSchema, fieldId: idSchema });
export const bindingSchema = z.strictObject({
  id: idSchema,
  source: portSchema,
  target: portSchema,
  guard: z.literal("non-null").optional(),
  fallback: z.json().optional(),
});

export const flowSchema = z.strictObject({
  id: idSchema,
  operationId: idSchema,
  name: nameSchema.optional(),
  nodes: z.array(flowNodeSchema),
  edges: z.array(controlEdgeSchema),
  bindings: z.array(bindingSchema),
});

export const contractFormatSchema = z.enum(["openapi", "avro"]);
export const contractOwnershipSchema = z.enum(["generated", "imported", "external"]);
export const contractSchema = z.strictObject({
  id: idSchema,
  componentId: idSchema,
  name: nameSchema,
  version: nameSchema,
  ownership: contractOwnershipSchema,
  format: contractFormatSchema,
  operationIds: z.array(idSchema),
  definition: definitionText.optional(),
});

export const avroSchema = z.strictObject({
  id: idSchema,
  componentId: idSchema,
  name: nameSchema.optional(),
  version: nameSchema,
  raw: definitionText,
  contractId: idSchema.optional(),
  role: z.enum(["request", "response", "key", "value"]).optional(),
});

export const dependencyReferenceSchema = z.strictObject({
  id: idSchema,
  consumerOperationId: idSchema,
  kind: z.enum(["contract", "schema", "field"]),
  targetId: idSchema,
});

export const positionSchema = z.strictObject({ x: z.number().finite(), y: z.number().finite() });
export const layoutSchema = z.strictObject({
  components: z.record(idSchema, positionSchema),
  nodes: z.record(idSchema, positionSchema),
});

export const projectSnapshotSchema = z.strictObject({
  projectId: idSchema,
  version: z.number().int().nonnegative(),
  components: z.array(componentSchema),
  operations: z.array(operationSchema),
  flows: z.array(flowSchema),
  contracts: z.array(contractSchema),
  schemas: z.array(avroSchema),
  references: z.array(dependencyReferenceSchema),
  layout: layoutSchema,
});

export type Component = z.infer<typeof componentSchema>;
export type Field = z.infer<typeof fieldSchema>;
export type FieldType = z.infer<typeof fieldTypeSchema>;
export type Operation = z.infer<typeof operationSchema>;
export type FlowNode = z.infer<typeof flowNodeSchema>;
export type ControlEdge = z.infer<typeof controlEdgeSchema>;
export type Port = z.infer<typeof portSchema>;
export type Binding = z.infer<typeof bindingSchema>;
export type Flow = z.infer<typeof flowSchema>;
export type ContractFormat = z.infer<typeof contractFormatSchema>;
export type ContractOwnership = z.infer<typeof contractOwnershipSchema>;
export type Contract = z.infer<typeof contractSchema>;
export type AvroSchema = z.infer<typeof avroSchema>;
export type DependencyReference = z.infer<typeof dependencyReferenceSchema>;
export type Position = z.infer<typeof positionSchema>;
export type Layout = z.infer<typeof layoutSchema>;
export type ProjectSnapshot = z.infer<typeof projectSnapshotSchema>;

export function getNodePorts(node: FlowNode, operation: Operation, operations: ReadonlyMap<string, Operation>) {
  switch (node.kind) {
    case "input": return { source: operation.inputs, target: [] };
    case "output": return { source: [], target: operation.outputs };
    case "call": {
      const provider = operations.get(node.providerOperationId);
      return { source: provider?.outputs ?? [], target: provider?.inputs ?? [] };
    }
    case "transform": return { source: node.outputs ?? [], target: node.inputs ?? [] };
    case "condition":
    case "merge": return { source: [], target: [] };
  }
}

export const evidenceSchema = z.strictObject({
  componentId: idSchema.optional(),
  operationId: idSchema.optional(),
  contractId: idSchema.optional(),
  schemaId: idSchema.optional(),
  flowId: idSchema.optional(),
  nodeId: idSchema.optional(),
  fieldId: idSchema.optional(),
  description: z.string().optional(),
});

export const diagnosticSchema = z.strictObject({
  code: z.string(),
  severity: z.enum(["error", "unresolved", "warning"]),
  message: z.string(),
  componentId: idSchema.optional(),
  entityId: idSchema.optional(),
  fieldPath: z.array(z.string()).optional(),
  trace: z.array(evidenceSchema).optional(),
  hint: z.string().optional(),
  blocking: z.boolean().optional(),
});

export const impactSchema = z.strictObject({
  componentId: idSchema,
  operationId: idSchema,
  kind: z.enum(["incompatible", "potential"]),
  path: z.array(evidenceSchema),
  message: z.string(),
});

function changeSchema<T extends z.ZodType>(value: T) {
  return z.strictObject({
    id: idSchema,
    kind: z.enum(["added", "removed", "modified"]),
    before: value.optional(),
    after: value.optional(),
    evidence: z.array(evidenceSchema).optional(),
  });
}

export const semanticDiffSchema = z.strictObject({
  components: z.array(changeSchema(componentSchema)),
  operations: z.array(changeSchema(operationSchema)),
  flows: z.array(changeSchema(flowSchema)),
  contracts: z.array(changeSchema(contractSchema)),
  schemas: z.array(changeSchema(avroSchema)),
  references: z.array(changeSchema(dependencyReferenceSchema)),
});

export const contractSuggestionSchema = z.strictObject({
  contractId: idSchema,
  definition: definitionText,
  evidence: z.array(evidenceSchema).optional(),
});

export const previewSchema = z.strictObject({
  candidate: projectSnapshotSchema,
  diff: semanticDiffSchema,
  diagnostics: z.array(diagnosticSchema),
  impacts: z.array(impactSchema),
  eligible: z.boolean(),
  suggestions: z.array(contractSuggestionSchema),
});

export type Evidence = z.infer<typeof evidenceSchema>;
export type Diagnostic = z.infer<typeof diagnosticSchema>;
export type Impact = z.infer<typeof impactSchema>;
export type Change<T> = { id: string; kind: "added" | "removed" | "modified"; before?: T; after?: T; evidence?: Evidence[] };
export type SemanticDiff = z.infer<typeof semanticDiffSchema>;
export type ContractSuggestion = z.infer<typeof contractSuggestionSchema>;
export type Preview = z.infer<typeof previewSchema>;

const consumedDefinition = {
  component: componentSchema,
  contract: contractSchema.optional(),
  schema: avroSchema.optional(),
  operation: operationSchema.optional(),
  field: fieldSchema.optional(),
};

export const componentDetailSchema = z.strictObject({
  component: componentSchema,
  operations: z.array(operationSchema),
  contracts: z.array(contractSchema),
  schemas: z.array(avroSchema),
  consumed: z.array(z.union([
    z.strictObject({ ...consumedDefinition, reference: dependencyReferenceSchema }),
    z.strictObject({
      ...consumedDefinition,
      contract: contractSchema,
      operation: operationSchema,
      call: z.strictObject({ nodeId: idSchema, flowId: idSchema, consumerOperationId: idSchema }),
    }),
  ])),
});

export type ComponentDetail = z.infer<typeof componentDetailSchema>;

export function emptySnapshot(projectId: string): ProjectSnapshot {
  return {
    projectId: idSchema.parse(projectId), version: 0,
    components: [], operations: [], flows: [], contracts: [], schemas: [], references: [],
    layout: { components: {}, nodes: {} },
  };
}

export function getComponentDetail(snapshot: ProjectSnapshot, id: string): ComponentDetail | undefined {
  const component = snapshot.components.find((item) => item.id === id);
  if (!component) return undefined;

  const operations = snapshot.operations.filter((item) => item.componentId === id);
  const contracts = snapshot.contracts.filter((item) => item.componentId === id);
  const schemas = snapshot.schemas.filter((item) => item.componentId === id);
  const operationIds = new Set(operations.map((item) => item.id));
  const consumed: ComponentDetail["consumed"] = [];

  for (const reference of snapshot.references) {
    if (!operationIds.has(reference.consumerOperationId)) continue;
    const contract = reference.kind === "contract" ? snapshot.contracts.find((item) => item.id === reference.targetId) : undefined;
    const schema = reference.kind === "schema" ? snapshot.schemas.find((item) => item.id === reference.targetId) : undefined;
    const operation = reference.kind === "field" ? snapshot.operations.find((item) =>
      item.inputs.some((field) => field.id === reference.targetId) || item.outputs.some((field) => field.id === reference.targetId)) : undefined;
    const field = operation && [...operation.inputs, ...operation.outputs].find((item) => item.id === reference.targetId);
    const ownerId = contract?.componentId ?? schema?.componentId ?? operation?.componentId;
    const owner = snapshot.components.find((item) => item.id === ownerId);
    if (owner && owner.id !== id) consumed.push({ reference, component: owner, contract, schema, operation, field });
  }

  for (const flow of snapshot.flows) {
    if (!operationIds.has(flow.operationId)) continue;
    for (const node of flow.nodes) {
      if (node.kind !== "call") continue;
      const provider = snapshot.operations.find((item) => item.id === node.providerOperationId);
      const owner = snapshot.components.find((item) => item.id === provider?.componentId);
      if (!provider || !owner || owner.id === id) continue;
      for (const contract of snapshot.contracts) {
        if (contract.componentId !== owner.id || !contract.operationIds.includes(provider.id)) continue;
        consumed.push({
          component: owner, contract, operation: provider,
          call: { nodeId: node.id, flowId: flow.id, consumerOperationId: flow.operationId },
        });
      }
    }
  }

  return { component, operations, contracts, schemas, consumed };
}

/** Stable JSON for signatures and comparisons. Array order and raw text are preserved. */
export function canonicalStringify(value: unknown): string {
  const json = JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    const object = item as Record<string, unknown>;
    return Object.fromEntries(Object.keys(object).sort().map((key) => [key, object[key]]));
  });
  if (json === undefined) throw new TypeError("Value has no JSON representation");
  return json;
}
