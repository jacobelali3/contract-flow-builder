import { Type, type Schema } from "avsc";
import type {
  Binding, Diagnostic, Evidence, Field, FieldType, Flow, FlowNode, Operation, ProjectSnapshot,
} from "./model";

export function byId<T extends { id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function parseAvro(raw: string): { ok: true; value: unknown } | { ok: false; message: string } {
  let schema: unknown;
  try {
    schema = JSON.parse(raw);
  } catch (error) {
    return { ok: false, message: `Invalid JSON. ${(error as Error).message}` };
  }
  try {
    Type.forSchema(schema as Schema, { assertLogicalTypes: true });
    return { ok: true, value: schema };
  } catch (error) {
    return { ok: false, message: `Invalid Avro schema. ${(error as Error).message}` };
  }
}

const transformSignatures = new Map<string, readonly [FieldType, FieldType]>([
  ["trim", ["string", "string"]],
  ["lowercase", ["string", "string"]],
  ["uppercase", ["string", "string"]],
  ["string-length", ["string", "integer"]],
  ["integer-to-number", ["integer", "number"]],
  ["integer-to-string", ["integer", "string"]],
  ["boolean-not", ["boolean", "boolean"]],
]);

type OperationAnalysis = {
  outputs: Set<string>;
  evidence: Map<string, Evidence[]>;
};

type Value = {
  field: Field;
  evidence: Evidence[];
};

export function fieldAccepts(target: FieldType, source: FieldType): boolean {
  return target === source || (target === "number" && source === "integer");
}

function acceptsFallback(field: Field, fallback: Binding["fallback"]): boolean {
  if (fallback === null) return field.nullable;
  switch (field.type) {
    case "array": return Array.isArray(fallback);
    case "object": return typeof fallback === "object" && !Array.isArray(fallback);
    case "integer": return typeof fallback === "number" && Number.isInteger(fallback);
    default: return typeof fallback === field.type;
  }
}

function uniqueEvidence(items: Evidence[]): Evidence[] {
  const identified = new Map(items.map((item) => [JSON.stringify(item), item]));
  return [...identified.values()];
}

function graph(flow: Flow, nodes: FlowNode[]) {
  const parents = new Map(nodes.map(({ id }) => [id, [] as string[]]));
  const children = new Map(nodes.map(({ id }) => [id, [] as string[]]));
  for (const edge of byId(flow.edges)) {
    parents.get(edge.targetNodeId)?.push(edge.sourceNodeId);
    children.get(edge.sourceNodeId)?.push(edge.targetNodeId);
  }

  const pending = new Map(nodes.map(({ id }) => [id, parents.get(id)!.length]));
  const queue = nodes.filter(({ id }) => pending.get(id) === 0).map(({ id }) => id);
  for (let i = 0; i < queue.length; i++) {
    for (const child of children.get(queue[i])!) {
      const remaining = pending.get(child)! - 1;
      pending.set(child, remaining);
      if (remaining === 0) queue.push(child);
    }
  }

  const cycle: string[] = [];
  if (queue.length !== nodes.length) {
    const visited = new Map<string, number>();
    let id = nodes.find((node) => pending.get(node.id)!)!.id;
    while (!visited.has(id)) {
      visited.set(id, cycle.length);
      cycle.push(id);
      id = parents.get(id)!.find((parent) => pending.get(parent)!)!;
    }
    cycle.splice(0, visited.get(id)!);
    cycle.push(id);
    cycle.reverse();
  }
  return { parents, children, order: queue, cycle };
}

type Graph = ReturnType<typeof graph>;

function ancestorsOf(id: string, control: Graph, reachable: Set<string>): Set<string> {
  const ancestors = new Set<string>();
  const pending = [...control.parents.get(id)!];
  while (pending.length) {
    const parent = pending.pop()!;
    if (!reachable.has(parent) || ancestors.has(parent)) continue;
    ancestors.add(parent);
    pending.push(...control.parents.get(parent)!);
  }
  return ancestors;
}

/** Finds a path with no guaranteed source, stopping as soon as every predecessor is covered. */
function uncoveredPath(
  target: string, guaranteed: Set<string>, control: Graph, reachable: Set<string>,
): string[] | undefined {
  const next = new Map([[target, ""]]);
  const pending = [target];
  while (pending.length) {
    const id = pending.pop()!;
    if (guaranteed.has(id)) continue;
    const parents = control.parents.get(id)!.filter((parent) => reachable.has(parent));
    if (!parents.length) {
      const path: string[] = [];
      for (let step = id; step; step = next.get(step)!) path.push(step);
      return path;
    }
    for (const parent of parents) {
      if (next.has(parent)) continue;
      next.set(parent, id);
      pending.push(parent);
    }
  }
}

function analyzeFlow(
  operation: Operation,
  flow: Flow,
  operations: Map<string, Operation>,
  provenOutputs: Map<string, Set<string>>,
  diagnostics: Diagnostic[],
): OperationAnalysis {
  const outputs = new Set<string>();
  const evidence = new Map<string, Evidence[]>();
  const nodes = byId(flow.nodes);
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const control = graph(flow, nodes);
  const location = { componentId: operation.componentId, operationId: operation.id, flowId: flow.id };
  const at = (nodeId: string, fieldId?: string): Evidence => ({ ...location, nodeId, fieldId });
  const report = (
    code: string, message: string, trace: Evidence[], hint: string,
    severity: Diagnostic["severity"] = "error", blocking = true,
  ) => {
    const { nodeId, fieldId } = trace[0] ?? {};
    diagnostics.push({
      code, severity, blocking, message, componentId: operation.componentId,
      entityId: nodeId ?? flow.id,
      fieldPath: [operation.id, flow.id, ...[nodeId, fieldId].filter((id): id is string => !!id)],
      trace: trace.length ? trace : [location], hint,
    });
  };

  if (control.cycle.length) {
    report("CONTROL_CYCLE", `Control cycle: ${control.cycle.join(" → ")}.`,
      control.cycle.map((id) => at(id)), "Remove a control edge from the cycle.");
    return { outputs, evidence };
  }

  const entryNodes = nodes.filter((node) => node.kind === "input");
  const reachable = new Set<string>();
  const entries = new Set(entryNodes.map((node) => node.id));
  for (const id of control.order) {
    const parents = control.parents.get(id)!;
    if (entries.has(id) || (!entries.size && !parents.length) || parents.some((parent) => reachable.has(parent))) {
      reachable.add(id);
    } else {
      report("NODE_UNREACHABLE", "This node has no control path from a flow input.",
        [at(id)], "Connect it to the execution flow.", "warning", false);
    }
  }

  const values = new Map<string, Map<string, Value>>();
  for (const node of nodes) values.set(node.id, new Map());

  const bindingsByNode = new Map<string, Map<string, Binding[]>>();
  for (const binding of byId(flow.bindings)) {
    let fields = bindingsByNode.get(binding.target.nodeId);
    if (!fields) bindingsByNode.set(binding.target.nodeId, fields = new Map());
    const bindings = fields.get(binding.target.fieldId) ?? [];
    bindings.push(binding);
    fields.set(binding.target.fieldId, bindings);
  }

  const outputNodes = nodes.filter((node) => node.kind === "output" && reachable.has(node.id));
  const outputFields = new Map(outputNodes.map((node) => [node.id, new Map<string, Evidence[]>()]));
  const upstream = new Map<string, Set<string>>();
  const ancestors = (nodeId: string) => {
    let result = upstream.get(nodeId);
    if (!result) upstream.set(nodeId, result = ancestorsOf(nodeId, control, reachable));
    return result;
  };
  for (const id of control.order) {
    if (!reachable.has(id)) continue;
    const node = nodeById.get(id)!;
    const nodeValues = values.get(id)!;
    if (node.kind === "condition") {
      const branches = flow.edges.filter((edge) => edge.sourceNodeId === id).map((edge) => edge.branch);
      if (branches.length !== 2 || !branches.includes("true") || !branches.includes("false")) {
        report("CONDITION_INCOMPLETE", "The condition needs one true edge and one false edge.",
          [at(id)], "Label or add both control paths.", "unresolved");
      }
      continue;
    }
    if (node.kind === "merge") continue;
    if (node.kind === "input") {
      if (control.parents.get(id)!.length) {
        report("INPUT_NOT_ENTRY", "A flow input must start an execution path.",
          [at(id)], "Remove incoming control edges from this input.");
      }
      for (const field of byId(operation.inputs)) {
        nodeValues.set(field.id, { field, evidence: [at(id, field.id)] });
      }
      continue;
    }
    const provider = node.kind === "call" ? operations.get(node.providerOperationId) : undefined;
    if (node.kind === "call" && !provider) {
      report("PROVIDER_UNKNOWN", `Provider operation ${node.providerOperationId} is missing.`,
        [at(id)], "Select a provider operation declared in the project.", "unresolved");
      continue;
    }
    const targets = node.kind === "output" ? operation.outputs : (provider?.inputs ?? (node.kind === "transform" ? node.inputs ?? [] : []));
    if (node.kind === "output" && control.children.get(id)!.length) {
      report("OUTPUT_NOT_EXIT", "A flow output must finish its execution path.",
        [at(id)], "Remove outgoing control edges from this output.");
    }

    const inputEvidence: Evidence[] = [];
    let inputsValid = true;
    for (const field of byId(targets)) {
      const providerEvidence: Evidence[] = provider
        ? [{ componentId: provider.componentId, operationId: provider.id, fieldId: field.id }] : [];
      const bindings = bindingsByNode.get(id)?.get(field.id) ?? [];
      const guaranteed = new Set<string>();
      const sources: string[] = [];
      const usable: Evidence[] = [];
      let hasFallback = false;
      let invalid = false;
      for (const binding of bindings) {
        const { source } = binding;
        const sourceValue = values.get(source.nodeId)?.get(source.fieldId);
        const trace = [at(id, field.id), at(source.nodeId, source.fieldId), ...providerEvidence, ...(sourceValue?.evidence ?? [])];
        const fail = (code: string, message: string, hint: string, severity: Diagnostic["severity"] = "error") => {
          report(code, message, uniqueEvidence(trace), hint, severity, severity === "error" || field.required);
          invalid = true;
        };
        if (!ancestors(id).has(source.nodeId)) {
          fail("SOURCE_NOT_REACHABLE", `The source of ${field.name} does not execute before this node.`,
            "Bind a field produced on an incoming control path.", "unresolved");
          continue;
        }
        if (binding.fallback !== undefined && !acceptsFallback(field, binding.fallback)) {
          fail("FALLBACK_TYPE_MISMATCH", `The fallback for ${field.name} does not satisfy its type or nullability.`,
            "Use a fallback allowed by the target field.");
          continue;
        }
        if (!sourceValue && binding.fallback === undefined) {
          fail("SOURCE_MISSING", `The source of ${field.name} has no supported value declaration.`,
            "Provide a declared source or a typed fallback.", "unresolved");
          continue;
        }
        const sourceField = sourceValue?.field;
        if (sourceField && !fieldAccepts(field.type, sourceField.type)) {
          fail("TYPE_MISMATCH", `${sourceField.name} is ${sourceField.type}, but ${field.name} expects ${field.type}.`,
            "Bind a compatible field or add a supported conversion.");
          continue;
        }
        if (sourceField?.nullable && !field.nullable && !binding.guard) {
          fail("NULLABILITY_MISMATCH", `${sourceField.name} may be null, but ${field.name} does not allow null.`,
            "Use a non-null source or declare a guard and a fallback when the target is required.");
          continue;
        }
        if (binding.fallback !== undefined) hasFallback = true;
        if (sourceField?.required && !(sourceField.nullable && binding.guard)) guaranteed.add(source.nodeId);
        if (sourceValue) sources.push(source.nodeId);
        usable.push(...trace.slice(1));
        if (binding.fallback !== undefined) {
          usable.push({ ...at(id, field.id), description: `Binding ${binding.id} supplies a typed fallback.` });
        }
      }

      const overlaps = sources.some((source, index) => sources.slice(0, index).some((other) =>
        other === source || ancestors(source).has(other) || ancestors(other).has(source)));
      if (overlaps || (hasFallback && bindings.length > 1 && usable.length)) {
        report("AMBIGUOUS_BINDINGS", `More than one binding can supply ${field.name} on the same control path.`,
          uniqueEvidence([at(id, field.id), ...usable]), "Use mutually exclusive sources or a single binding.");
        invalid = true;
      }

      if (field.required && !hasFallback) {
        const missing = uncoveredPath(id, guaranteed, control, reachable);
        if (missing && !invalid) {
          const code = !bindings.length ? "SOURCE_MISSING" : guaranteed.size ? "BRANCH_SOURCE_MISSING" : "PRESENCE_NOT_GUARANTEED";
          report(code, `${field.name} needs a guaranteed value${guaranteed.size ? " on every reachable branch" : ""}.`,
            uniqueEvidence([at(id, field.id), ...providerEvidence, ...missing.slice(0, -1).map((step) => at(step)), ...usable]),
            "Bind a required field on each incoming path or declare a typed fallback.", "unresolved");
        }
        if (missing) invalid = true;
      }
      if (invalid) inputsValid = false;
      if (usable.length && !invalid) {
        const trace = uniqueEvidence([at(id, field.id), ...usable]);
        inputEvidence.push(...trace);
        outputFields.get(id)?.set(field.id, trace);
      }
    }

    if (node.kind === "transform") {
      const [input] = node.inputs ?? [];
      const [output] = node.outputs ?? [];
      const signature = node.transformation === "identity" && input
        ? [input.type, input.type] : transformSignatures.get(node.transformation);
      if (!signature && node.transformation !== "identity") {
        report("TRANSFORM_UNSUPPORTED", `The transformation ${node.transformation} is unsupported.`,
          [at(id)], "Choose a supported transformation.", "unresolved");
        continue;
      }
      if (!input || !output || !signature || node.inputs?.length !== 1 || node.outputs?.length !== 1 ||
          input.type !== signature[0] || output.type !== signature[1] ||
          !input.required || input.nullable || !output.required || output.nullable) {
        report("TRANSFORM_SIGNATURE", `The declared ports do not match the ${node.transformation} signature.`,
          [at(id)], "Declare one required, non-null input and output with the transformation's supported types.");
        continue;
      }
      if (inputsValid) nodeValues.set(output.id, {
        field: output, evidence: uniqueEvidence([at(id, output.id), ...inputEvidence]),
      });
    }
    if (provider && inputsValid) {
      for (const field of byId(provider.outputs)) {
        if (provenOutputs.has(provider.id) && !provenOutputs.get(provider.id)?.has(field.id)) continue;
        nodeValues.set(field.id, { field, evidence: uniqueEvidence([
          { ...at(id, field.id), description: `Response from ${provider.name}.` },
          { componentId: provider.componentId, operationId: provider.id, fieldId: field.id },
          ...inputEvidence,
        ]) });
      }
    }
  }

  const terminal = nodes.filter((node) => reachable.has(node.id) && !control.children.get(node.id)!.length);
  const missingExit = terminal.find((node) => node.kind !== "output");
  for (const field of byId(operation.outputs)) {
    const traces = outputNodes.flatMap((node) => outputFields.get(node.id)?.get(field.id) ?? []);
    if (!outputNodes.length || missingExit) {
      if (field.required) report("OUTPUT_PATH_MISSING", `No output binding for ${field.name} on an execution path.`,
        [missingExit ? at(missingExit.id, field.id) : { ...location, fieldId: field.id }],
        "Add an output node and bind this field on the missing path.", "unresolved");
      if (field.required) continue;
    }
    if (traces.length && (!field.required || outputNodes.every((node) => outputFields.get(node.id)?.has(field.id)))) {
      outputs.add(field.id);
      evidence.set(field.id, uniqueEvidence(traces));
    }
  }
  return { outputs, evidence };
}

export function analyzeFlows(snapshot: ProjectSnapshot, diagnostics: Diagnostic[]): Map<string, OperationAnalysis> {
  const operations = new Map(snapshot.operations.map((op) => [op.id, op]));
  const flows = byId(snapshot.flows);
  const provenOutputs = new Map(flows.map((flow) => [flow.operationId, new Set<string>()]));
  const analyses = new Map<string, OperationAnalysis>();
  // Establish grounded capabilities first. A cycle of response declarations cannot
  // seed its own evidence; inputs, explicit providers without flows and fallbacks can.
  for (;;) {
    let added = false;
    for (const flow of flows) {
      const operation = operations.get(flow.operationId);
      if (!operation) continue;
      const analysis = analyzeFlow(operation, flow, operations, provenOutputs, []);
      const supported = provenOutputs.get(operation.id)!;
      for (const id of analysis.outputs) {
        if (!supported.has(id)) { supported.add(id); added = true; }
      }
    }
    if (!added) break;
  }
  // Newly available sources can expose ambiguous mappings. Narrow the grounded
  // capabilities until those failures and their dependent outputs are removed.
  for (;;) {
    let changed = false;
    const passFindings: Diagnostic[] = [];
    for (const flow of flows) {
      const operation = operations.get(flow.operationId);
      if (!operation) continue;
      const analysis = analyzeFlow(operation, flow, operations, provenOutputs, passFindings);
      const previous = provenOutputs.get(operation.id)!;
      const supported = new Set([...analysis.outputs].filter((id) => previous.has(id)));
      analysis.outputs = supported;
      analyses.set(operation.id, analysis);
      if (previous.size !== supported.size) {
        provenOutputs.set(operation.id, supported);
        changed = true;
      }
    }
    if (!changed) {
      diagnostics.push(...passFindings);
      return analyses;
    }
  }
}
