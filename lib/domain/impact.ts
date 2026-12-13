import type {
  Change, Diagnostic, Evidence, Flow, Impact, Operation, ProjectSnapshot, SemanticDiff,
} from "./model";
import { canonicalStringify } from "./model";
import { byId } from "./validate";

function changes<T extends { id: string }>(
  baseline: T[],
  candidate: T[],
  normalize: (item: T) => unknown = (item) => item,
  evidence?: Map<string, Evidence[]>,
): Change<T>[] {
  const before = new Map(baseline.map((item) => [item.id, item]));
  const after = new Map(candidate.map((item) => [item.id, item]));
  const ids = [...new Set([...before.keys(), ...after.keys()])].sort();
  return ids.flatMap((id): Change<T>[] => {
    const old = before.get(id);
    const next = after.get(id);
    if (!old) return [{ id, kind: "added", after: next, evidence: evidence?.get(id) }];
    if (!next) return [{ id, kind: "removed", before: old, evidence: evidence?.get(id) }];
    if (canonicalStringify(normalize(old)) === canonicalStringify(normalize(next))) return [];
    return [{ id, kind: "modified", before: old, after: next, evidence: evidence?.get(id) }];
  });
}

function normalizedOperation(operation: Operation) {
  return { ...operation, inputs: byId(operation.inputs), outputs: byId(operation.outputs) };
}

function normalizedFlow(flow: Flow) {
  const nodes = byId(flow.nodes).map((node) => node.kind === "transform"
    ? { ...node, inputs: byId(node.inputs ?? []), outputs: byId(node.outputs ?? []) }
    : node);
  return { ...flow, nodes, edges: byId(flow.edges), bindings: byId(flow.bindings) };
}

export function computeDiff(
  baseline: ProjectSnapshot, candidate: ProjectSnapshot, contractEvidence: Map<string, Evidence[]>,
): SemanticDiff {
  return {
    components: changes(baseline.components, candidate.components),
    operations: changes(baseline.operations, candidate.operations, normalizedOperation),
    flows: changes(baseline.flows, candidate.flows, normalizedFlow),
    contracts: changes(baseline.contracts, candidate.contracts,
      (contract) => ({ ...contract, operationIds: [...contract.operationIds].sort() }), contractEvidence),
    schemas: changes(baseline.schemas, candidate.schemas),
    references: changes(baseline.references, candidate.references),
  };
}

type Edge = { consumer: string; evidence: Evidence };
type Seed = { keys: string[]; path: Evidence; changedFields?: Set<string> };

const operationKey = (id: string) => `operation:${id}`;

function fieldIds(change: Change<Operation>): Set<string> {
  return new Set([
    ...changes(change.before?.inputs ?? [], change.after?.inputs ?? []),
    ...changes(change.before?.outputs ?? [], change.after?.outputs ?? []),
  ].map((field) => field.id));
}

function buildGraph(baseline: ProjectSnapshot, candidate: ProjectSnapshot) {
  const reverse = new Map<string, Edge[]>();
  const knownEdges = new Map<string, Set<string>>();
  const candidateFields = new Map<string, Set<string>>();
  for (const snapshot of [candidate, baseline]) {
    const operations = new Map(snapshot.operations.map((operation) => [operation.id, operation]));
    const fields = new Map(snapshot.operations.flatMap((operation) => [...operation.inputs, ...operation.outputs].map((field) =>
      [field.id, { componentId: operation.componentId, operationId: operation.id, fieldId: field.id }] as const)));
    const connect = (key: string, consumer: Operation, evidence: Evidence, edgeId: string) => {
      const edges = reverse.get(key) ?? [];
      const known = knownEdges.get(key) ?? new Set();
      if (known.has(edgeId)) return;
      known.add(edgeId);
      knownEdges.set(key, known);
      edges.push({ consumer: consumer.id, evidence });
      reverse.set(key, edges);
    };
    for (const flow of byId(snapshot.flows)) {
      const consumer = operations.get(flow.operationId);
      if (!consumer) continue;
      for (const node of byId(flow.nodes)) {
        if (node.kind !== "call") continue;
        connect(operationKey(node.providerOperationId), consumer, {
          componentId: consumer.componentId, operationId: consumer.id, flowId: flow.id, nodeId: node.id,
          description: `Call from ${consumer.name}.`,
        }, node.id);
      }
      for (const binding of snapshot === candidate ? flow.bindings : []) {
        for (const port of [binding.source, binding.target]) {
          const nodeFields = candidateFields.get(port.nodeId) ?? new Set();
          nodeFields.add(port.fieldId);
          candidateFields.set(port.nodeId, nodeFields);
        }
      }
    }
    for (const reference of byId(snapshot.references)) {
      const consumer = operations.get(reference.consumerOperationId);
      if (!consumer) continue;
      const location = reference.kind === "field" ? fields.get(reference.targetId) : undefined;
      const evidence = {
        ...location,
        componentId: consumer.componentId, operationId: consumer.id,
        ...(reference.kind === "contract" ? { contractId: reference.targetId } : {}),
        ...(reference.kind === "schema" ? { schemaId: reference.targetId } : {}),
        description: `Explicit ${reference.kind} reference from ${consumer.name}.`,
      };
      connect(`${reference.kind}:${reference.targetId}`, consumer, evidence, reference.id);
      if (location) connect(operationKey(location.operationId), consumer, evidence, reference.id);
    }
  }
  return { reverse, candidateFields };
}

function collectSeeds(diff: SemanticDiff, operations: Map<string, Operation>, contracts: Map<string, ProjectSnapshot["contracts"][number]>): Seed[] {
  const seeds: Seed[] = [];
  for (const change of diff.operations) {
    const operation = (change.after ?? change.before)!;
    const fields = fieldIds(change);
    seeds.push({
      keys: [operationKey(operation.id), ...[...fields].map((id) => `field:${id}`)],
      changedFields: fields,
      path: { componentId: operation.componentId, operationId: operation.id, description: `Operation ${operation.name} ${change.kind}.` },
    });
  }
  for (const change of diff.flows) {
    const flow = (change.after ?? change.before)!;
    const operation = operations.get(flow.operationId);
    seeds.push({
      keys: [operationKey(flow.operationId)],
      path: { componentId: operation?.componentId, operationId: flow.operationId, flowId: flow.id, description: `Execution flow ${change.kind}.` },
    });
  }
  for (const change of diff.contracts) {
    const contract = (change.after ?? change.before)!;
    const operationKeys = [...new Set([
      ...(change.before?.operationIds ?? []), ...(change.after?.operationIds ?? []),
    ].sort())].map(operationKey);
    seeds.push({
      keys: [`contract:${contract.id}`, ...operationKeys],
      path: { componentId: contract.componentId, contractId: contract.id, description: `Contract ${contract.name} ${change.kind}.` },
    });
  }
  for (const change of diff.schemas) {
    const schema = (change.after ?? change.before)!;
    const contract = schema.contractId && contracts.get(schema.contractId);
    const keys = [`schema:${schema.id}`];
    if (contract) keys.push(`contract:${contract.id}`, ...[...contract.operationIds].sort().map(operationKey));
    seeds.push({
      keys,
      path: { componentId: schema.componentId, schemaId: schema.id, contractId: schema.contractId, description: `Avro schema ${change.kind}.` },
    });
  }
  return seeds;
}

const wireViolations = new Set([
  "TYPE_MISMATCH", "NULLABILITY_MISMATCH", "PRESENCE_NOT_GUARANTEED", "BRANCH_SOURCE_MISSING", "SOURCE_MISSING",
]);

export function computeImpact(
  baseline: ProjectSnapshot, candidate: ProjectSnapshot, diff: SemanticDiff, diagnostics: Diagnostic[],
): Impact[] {
  const { reverse, candidateFields } = buildGraph(baseline, candidate);
  const operations = new Map([...baseline.operations, ...candidate.operations].map((op) => [op.id, op]));
  const contracts = new Map([...baseline.contracts, ...candidate.contracts].map((contract) => [contract.id, contract]));
  const currentOperations = new Set(candidate.operations.map((op) => op.id));
  const impacts: Impact[] = [];
  for (const seed of collectSeeds(diff, operations, contracts)) {
    const queue: { key: string; path: Evidence[] }[] = seed.keys.map((key) => ({ key, path: [seed.path] }));
    const seen = new Set(queue.map(({ key }) => key));
    const affected = new Map<string, Impact>();
    for (let i = 0; i < queue.length; i++) {
      const { key, path } = queue[i];
      for (const edge of reverse.get(key) ?? []) {
        if (seed.path.operationId === edge.consumer || !currentOperations.has(edge.consumer)) continue;
        const consumer = operations.get(edge.consumer)!;
        const providerId = key.startsWith("operation:") ? key.slice("operation:".length) : undefined;
        const proven = path.length === 1 && diagnostics.some((finding) => {
          if (finding.blocking === false || !finding.trace?.length) return false;
          if (seed.path.contractId && finding.code === "EXTERNAL_CONTRACT_INCOMPATIBLE") {
            return finding.trace.some(({ contractId, fieldId }) => contractId === seed.path.contractId && fieldId &&
              (edge.evidence.fieldId === fieldId || (edge.evidence.nodeId && candidateFields.get(edge.evidence.nodeId)?.has(fieldId))));
          }
          if (!providerId || !wireViolations.has(finding.code) || finding.trace[0].operationId !== consumer.id) return false;
          return finding.trace.some(({ operationId, fieldId, nodeId }) => operationId === providerId && !nodeId &&
            fieldId && seed.changedFields?.has(fieldId));
        });
        const nextPath = [...path, edge.evidence];
        const existing = affected.get(consumer.id);
        if (!existing || (proven && existing.kind !== "incompatible")) {
          affected.set(consumer.id, {
            componentId: consumer.componentId, operationId: consumer.id, path: nextPath,
            kind: proven ? "incompatible" : "potential",
            message: proven ? `${consumer.name} has a binding incompatible with the changed provider.`
              : `${consumer.name} depends on the changed definition or execution flow.`,
          });
        }
        const next = operationKey(consumer.id);
        if (!seen.has(next)) {
          seen.add(next);
          queue.push({ key: next, path: nextPath });
        }
      }
    }
    impacts.push(...affected.values());
  }
  return impacts;
}
