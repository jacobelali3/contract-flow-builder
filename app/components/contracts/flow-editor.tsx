"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, GitBranch, Link2, Plus, Workflow } from "lucide-react";
import { getNodePorts, type Binding, type ControlEdge, type Field, type Flow, type FlowNode, type Operation, type Port, type ProjectSnapshot } from "@/lib/domain/model";
import type { EditOperation } from "@/lib/domain/operations";
import { FieldEditor } from "./field-editor";
import { Graph, type DiagramNode } from "./graph";
import type { Apply } from "./workspace";

type Props = {
  snapshot: ProjectSnapshot; operation: Operation; editable: boolean; busy: boolean; apply: Apply;
  revisionLabel: string; focusNode?: string; focusField?: string; onRemoveOperation: () => void;
};
type EditorProps = Pick<Props, "editable" | "busy" | "apply">;
type PortChoice = { value: string; label: string; port: Port };
const nodeNames = { input: "Input", output: "Output", transform: "Transform", call: "Service call", condition: "Condition", merge: "Merge" };

function fieldRemoval(snapshot: ProjectSnapshot, fields: Field[], previous: Field[]): EditOperation[] {
  const retained = new Set(fields.map((field) => field.id));
  const removed = new Set(previous.filter((field) => !retained.has(field.id)).map((field) => field.id));
  return snapshot.flows.flatMap((flow) => flow.bindings
    .filter((binding) => removed.has(binding.source.fieldId) || removed.has(binding.target.fieldId))
    .map(({ id }) => ({ type: "binding.remove", id, flowId: flow.id })));
}

function OperationForm({ operation, snapshot, editable, busy, apply }: EditorProps & { operation: Operation; snapshot: ProjectSnapshot }) {
  const [local, setLocal] = useState<Operation>();
  const value = local ?? operation;
  function change(changes: Partial<Operation>) { setLocal({ ...value, ...changes }); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!local || !local.name.trim()) return;
    const dropped = fieldRemoval(snapshot, [...local.inputs, ...local.outputs], [...operation.inputs, ...operation.outputs]);
    if (await apply([...dropped, {
      type: "operation.update", id: operation.id,
      changes: {
        name: local.name.trim(), method: local.method ?? null, path: local.path?.trim() || null,
        inputs: local.inputs, outputs: local.outputs,
      },
    }])) setLocal(undefined);
  }

  return <form className="cv-form cv-card" onSubmit={submit} aria-label="Operation fields">
    <h3>Operation boundary</h3>
    <div className="cv-form-grid">
      <label>Operation name<input required value={value.name} disabled={!editable} onChange={(event) => change({ name: event.target.value })} /></label>
      <label>HTTP method<select value={value.method ?? ""} disabled={!editable} onChange={(event) => change({ method: (event.target.value || undefined) as Operation["method"] })}>
        <option value="">None</option>{["get", "post", "put", "patch", "delete", "options", "head", "trace"].map((method) =>
          <option key={method} value={method}>{method.toUpperCase()}</option>)}</select></label>
      <label>HTTP path<input value={value.path ?? ""} disabled={!editable} onChange={(event) => change({ path: event.target.value })} /></label>
    </div>
    <FieldEditor label="Request" fields={value.inputs} onChange={(inputs) => change({ inputs })} disabled={!editable} />
    <FieldEditor label="Response" fields={value.outputs} onChange={(outputs) => change({ outputs })} disabled={!editable} />
    {editable && <button className="cv-button" disabled={busy || !local}>Save operation</button>}
  </form>;
}

function NodeForm({ node, flow, snapshot, apply, busy }: { node: FlowNode; flow: Flow; snapshot: ProjectSnapshot; apply: Apply; busy: boolean }) {
  const [name, setName] = useState(node.name ?? "");
  const [provider, setProvider] = useState(node.kind === "call" ? node.providerOperationId : "");
  const [transformation, setTransformation] = useState(node.kind === "transform" ? node.transformation : "identity");
  const [inputs, setInputs] = useState(node.kind === "transform" ? node.inputs ?? [] : []);
  const [outputs, setOutputs] = useState(node.kind === "transform" ? node.outputs ?? [] : []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const changes = {
      name: name.trim() || null,
      ...(node.kind === "call" ? { providerOperationId: provider } : {}),
      ...(node.kind === "transform" ? { transformation: transformation.trim(), inputs, outputs } : {}),
    };
    const detached: EditOperation[] = [];
    if (node.kind === "call" && provider !== node.providerOperationId) {
      for (const binding of flow.bindings) {
        if (binding.source.nodeId === node.id || binding.target.nodeId === node.id) {
          detached.push({ type: "binding.remove", flowId: flow.id, id: binding.id });
        }
      }
    }
    if (node.kind === "transform") {
      detached.push(...fieldRemoval(snapshot, [...inputs, ...outputs], [...node.inputs ?? [], ...node.outputs ?? []]));
    }
    await apply([...detached, { type: "node.update", flowId: flow.id, id: node.id, changes }]);
  }

  function remove() {
    const operations: EditOperation[] = [
      ...flow.edges.filter((edge) => edge.sourceNodeId === node.id || edge.targetNodeId === node.id)
        .map((edge): EditOperation => ({ type: "edge.remove", flowId: flow.id, id: edge.id })),
      ...flow.bindings.filter((binding) => binding.source.nodeId === node.id || binding.target.nodeId === node.id)
        .map((binding): EditOperation => ({ type: "binding.remove", flowId: flow.id, id: binding.id })),
      { type: "node.remove", flowId: flow.id, id: node.id },
    ];
    void apply(operations);
  }

  return <form className="cv-form cv-card" onSubmit={submit}>
    <h4>{nodeNames[node.kind]} node</h4>
    <label>Node name<input value={name} onChange={(event) => setName(event.target.value)} /></label>
    {node.kind === "call" && <label>Call provider<select value={provider} onChange={(event) => setProvider(event.target.value)}>
      {snapshot.operations.map((item) => <option key={item.id} value={item.id}>
        {snapshot.components.find((owner) => owner.id === item.componentId)?.name} · {item.name}
      </option>)}
    </select></label>}
    {node.kind === "transform" && <>
      <label>Transformation<input value={transformation} required onChange={(event) => setTransformation(event.target.value)} /></label>
      <FieldEditor label="Transform input" fields={inputs} onChange={setInputs} />
      <FieldEditor label="Transform output" fields={outputs} onChange={setOutputs} />
    </>}
    <div className="cv-actions">
      <button className="cv-button" disabled={busy}>Save node</button>
      <button className="cv-button" disabled={busy} type="button" onClick={remove}>Remove node</button>
    </div>
  </form>;
}

function BindingForm({ flow, sources, targets, apply, busy, binding }: {
  flow: Flow; sources: PortChoice[]; targets: PortChoice[]; apply: Apply; busy: boolean; binding?: Binding;
}) {
  const [source, setSource] = useState(binding ? `${binding.source.nodeId}:${binding.source.fieldId}` : "");
  const [target, setTarget] = useState(binding ? `${binding.target.nodeId}:${binding.target.fieldId}` : "");
  const [nonNull, setNonNull] = useState(binding?.guard === "non-null");
  const [fallback, setFallback] = useState(binding?.fallback === undefined ? "" : JSON.stringify(binding.fallback));
  const [invalidFallback, setInvalidFallback] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sourcePort = sources.find((item) => item.value === source)?.port;
    const targetPort = targets.find((item) => item.value === target)?.port;
    if (!sourcePort || !targetPort) return;
    let fallbackValue: Binding["fallback"];
    try { fallbackValue = fallback.trim() ? JSON.parse(fallback) : undefined; }
    catch { setInvalidFallback(true); return; }
    setInvalidFallback(false);
    const ports = { source: sourcePort, target: targetPort, fallback: fallbackValue };
    const id = binding?.id ?? crypto.randomUUID();
    const ok = await apply(binding ? [{
      type: "binding.update", flowId: flow.id, id,
      changes: { ...ports, guard: nonNull ? "non-null" : null, clearFallback: fallbackValue === undefined },
    }] : [{
      type: "binding.create", flowId: flow.id, binding: { ...ports, id, guard: nonNull ? "non-null" : undefined },
    }]);
    if (ok && !binding) {
      setSource("");
      setTarget("");
      setFallback("");
      setNonNull(false);
    }
  }

  return <form className="cv-form cv-card" onSubmit={submit}>
    <div className="cv-form-grid">
      <label>Source field<select required value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="">Choose source</option>{sources.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      <label>Target field<select required value={target} onChange={(event) => setTarget(event.target.value)}>
        <option value="">Choose target</option>{targets.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
    </div>
    <label className="cv-check"><input type="checkbox" checked={nonNull} onChange={(event) => setNonNull(event.target.checked)} /> Non-null guard</label>
    <label>Fallback value (JSON)<input value={fallback} onChange={(event) => setFallback(event.target.value)} /></label>
    {invalidFallback && <p className="cv-invalid" role="alert">Enter a valid JSON fallback.</p>}
    <button className="cv-button" disabled={busy || !source || !target}>{binding ? "Save binding" : "Add binding"}</button>
  </form>;
}

function EdgeForm({ flow, label, apply, busy }: { flow: Flow; label: (nodeId: string) => string; apply: Apply; busy: boolean }) {
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [branch, setBranch] = useState<ControlEdge["branch"]>();
  const condition = flow.nodes.find((item) => item.id === source)?.kind === "condition";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source || !target) return;
    if (await apply([{ type: "edge.create", flowId: flow.id, edge: {
      id: crypto.randomUUID(), sourceNodeId: source, targetNodeId: target, branch: condition ? branch : undefined,
    } }])) {
      setSource(""); setTarget(""); setBranch(undefined);
    }
  }
  return <form onSubmit={submit} className="cv-form cv-card">
    <div className="cv-form-grid">
      <label>Control source<select required value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="">Choose source</option>{flow.nodes.map(({ id }) => <option key={id} value={id}>{label(id)}</option>)}</select></label>
      <label>Control target<select required value={target} onChange={(event) => setTarget(event.target.value)}>
        <option value="">Choose target</option>{flow.nodes.map(({ id }) => <option key={id} value={id}>{label(id)}</option>)}</select></label>
      {condition && <label>Branch<select value={branch ?? ""} onChange={(event) => setBranch((event.target.value || undefined) as ControlEdge["branch"])}>
        <option value="">None</option><option value="true">True</option><option value="false">False</option></select></label>}
    </div>
    <button className="cv-button" disabled={busy || !source || !target}>Add control edge</button>
  </form>;
}

function FlowContent({ flow, operation, snapshot, editable, busy, apply, focusNode, focusField }: Props & { flow: Flow }) {
  const [selected, setSelected] = useState(focusNode);
  const [provider, setProvider] = useState("");
  const [kind, setKind] = useState<Exclude<FlowNode["kind"], "call">>("transform");
  const operations = new Map(snapshot.operations.map((item) => [item.id, item]));
  const selectedNode = flow.nodes.find((item) => item.id === selected);
  const nodeName = (id: string) => {
    const node = flow.nodes.find((item) => item.id === id);
    if (!node) return id;
    return node.name ?? (node.kind === "call" ? operations.get(node.providerOperationId)?.name ?? "Service call" : nodeNames[node.kind]);
  };
  const portText = (field: Field) => `${field.name} (${field.type}${field.nullable ? ", nullable" : ""}${field.required ? "" : ", optional"})`;
  function ports(direction: "source" | "target"): PortChoice[] {
    return flow.nodes.flatMap((node) => getNodePorts(node, operation, operations)[direction].map((field) => ({
      value: `${node.id}:${field.id}`, label: `${nodeName(node.id)} · ${portText(field)}`, port: { nodeId: node.id, fieldId: field.id },
    })));
  }
  const sources = ports("source");
  const targets = ports("target");
  const describePort = (port: Port, choices: PortChoice[]) =>
    choices.find((choice) => choice.port.nodeId === port.nodeId && choice.port.fieldId === port.fieldId)?.label ?? port.fieldId;

  useEffect(() => {
    if (!focusNode && !focusField) return;
    const frame = window.requestAnimationFrame(() => {
      const target = focusField
        ? document.getElementById(`cv-field-${focusField}`) ?? document.getElementById(`cv-node-${focusNode}`)
        : document.getElementById(`cv-node-${focusNode}`);
      target?.focus();
      target?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusNode, focusField]);

  async function add(node: FlowNode) {
    const edits: EditOperation[] = [{ type: "node.create", flowId: flow.id, node }];
    const out = flow.nodes.find((item) => item.kind === "output");
    const incoming = flow.edges.filter((edge) => edge.targetNodeId === out?.id);
    if (out && incoming.length === 1 && (node.kind === "call" || node.kind === "transform")) {
      edits.push(
        { type: "edge.update", flowId: flow.id, id: incoming[0].id, changes: { targetNodeId: node.id } },
        { type: "edge.create", flowId: flow.id, edge: { id: crypto.randomUUID(), sourceNodeId: node.id, targetNodeId: out.id } },
      );
    }
    if (await apply(edits)) setSelected(node.id);
  }

  const order = new Map<string, number>(flow.nodes.filter((item) => item.kind === "input").map((item) => [item.id, 0]));
  for (let pass = 0; pass < flow.nodes.length; pass++) {
    for (const edge of flow.edges) {
      const rank = order.get(edge.sourceNodeId);
      if (rank !== undefined && !order.has(edge.targetNodeId)) order.set(edge.targetNodeId, rank + 1);
    }
  }
  const ranks = new Map<number, number>();
  const diagramNodes: DiagramNode[] = flow.nodes.map((node, index) => {
    const rank = order.get(node.id) ?? index;
    const row = ranks.get(rank) ?? 0;
    ranks.set(rank, row + 1);
    return {
      id: node.id, type: "cvNode",
      position: snapshot.layout.nodes[node.id] ?? { x: rank * 242, y: row * 115 },
      data: { name: nodeName(node.id), detail: nodeNames[node.kind], kind: node.kind },
    };
  });
  const diagramEdges = [
    ...flow.edges.map((edge) => ({ id: edge.id, source: edge.sourceNodeId, target: edge.targetNodeId, label: edge.branch })),
    ...flow.bindings.map((binding) => ({
      id: binding.id, source: binding.source.nodeId, target: binding.target.nodeId,
      style: { stroke: "#5bd9ae", strokeDasharray: "5 5", opacity: 0.8 }, type: "smoothstep",
    })),
  ];

  return <>
    <div className="cv-flow-graph">
      <Graph nodes={diagramNodes} edges={diagramEdges} selected={selected} onSelect={setSelected} label="Execution flow canvas"
        onMove={editable && !busy ? (id, position) => { void apply([{ type: "layout.set", kind: "node", id, position }]); } : undefined} />
    </div>
    <div className="cv-flow-sections">
      <section className="cv-card cv-flow-section" aria-label="Flow nodes">
        <h3>Flow nodes</h3>
        <div className="cv-actions cv-flow-node-buttons">{flow.nodes.map((node) => <button key={node.id} className={`cv-button ${selected === node.id ? "cv-active" : ""}`}
          id={`cv-node-${node.id}`} aria-pressed={selected === node.id} onClick={() => setSelected(node.id)} type="button">{nodeName(node.id)} · {nodeNames[node.kind]}</button>)}</div>
        {selectedNode && editable && <NodeForm key={selectedNode.id} node={selectedNode} flow={flow} snapshot={snapshot} apply={apply} busy={busy} />}
        {editable && <>
          <form className="cv-form cv-inline" onSubmit={(event) => {
            event.preventDefault();
            if (provider) void add({ id: crypto.randomUUID(), kind: "call", providerOperationId: provider });
          }}>
            <label>Provider operation<select value={provider} onChange={(event) => setProvider(event.target.value)} required>
              <option value="">Choose a provider</option>{snapshot.operations.map((item) => <option key={item.id} value={item.id}>
                {snapshot.components.find((owner) => owner.id === item.componentId)?.name} · {item.name}
              </option>)}</select></label>
            <button className="cv-button" disabled={busy || !provider}><Plus size={15} /> Add service call</button>
          </form>
          <form className="cv-form cv-inline" onSubmit={(event) => {
            event.preventDefault();
            const id = crypto.randomUUID();
            void add(kind === "transform" ? { id, kind, transformation: "identity", inputs: [], outputs: [] } : { id, kind });
          }}>
            <label>Node type<select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
              {(["transform", "condition", "merge", "input", "output"] as const).map((item) => <option key={item} value={item}>{nodeNames[item]}</option>)}
            </select></label>
            <button className="cv-button" disabled={busy}><Plus size={15} /> Add node</button>
          </form>
        </>}
      </section>
      <section className="cv-card cv-flow-section" aria-label="Field bindings">
        <h3><Link2 size={16} /> Field bindings</h3>
        {flow.bindings.length === 0 && <p className="cv-muted">No field bindings.</p>}
        {flow.bindings.map((binding) => <div className="cv-binding" key={binding.id}>
          <p>{describePort(binding.source, sources)} <ArrowRight size={14} /> {describePort(binding.target, targets)}</p>
          {editable && <div className="cv-actions">
            <details><summary>Edit binding</summary><BindingForm flow={flow} sources={sources} targets={targets} apply={apply} busy={busy} binding={binding} /></details>
            <button type="button" className="cv-button" disabled={busy} onClick={() => { void apply([{ type: "binding.remove", flowId: flow.id, id: binding.id }]); }}>Remove binding</button>
          </div>}
        </div>)}
        {editable && <BindingForm flow={flow} sources={sources} targets={targets} apply={apply} busy={busy} />}
      </section>
      <section className="cv-card cv-flow-section" aria-label="Control edges">
        <h3><GitBranch size={16} /> Control edges</h3>
        {flow.edges.length === 0 && <p className="cv-muted">No control edges.</p>}
        {flow.edges.map((edge) => <div className="cv-binding" key={edge.id}>
          <p>{nodeName(edge.sourceNodeId)} <ArrowRight size={14} /> {nodeName(edge.targetNodeId)} {edge.branch && `· ${edge.branch}`}</p>
          {editable && <button type="button" className="cv-button" disabled={busy} onClick={() => {
            void apply([{ type: "edge.remove", flowId: flow.id, id: edge.id }]);
          }}>Remove control edge</button>}
        </div>)}
        {editable && <EdgeForm flow={flow} label={nodeName} apply={apply} busy={busy} />}
      </section>
    </div>
  </>;
}

export function FlowEditor(props: Props) {
  const { snapshot, operation, editable, busy, apply, revisionLabel, onRemoveOperation } = props;
  const flow = snapshot.flows.find((item) => item.operationId === operation.id);

  function start() {
    const inputId = crypto.randomUUID();
    const outputId = crypto.randomUUID();
    const id = crypto.randomUUID();
    void apply([
      { type: "flow.create", flow: {
        id, operationId: operation.id, nodes: [{ id: inputId, kind: "input" }, { id: outputId, kind: "output" }],
        edges: [{ id: crypto.randomUUID(), sourceNodeId: inputId, targetNodeId: outputId }], bindings: [],
      } },
      { type: "operation.update", id: operation.id, changes: { flowId: id } },
    ]);
  }

  return <section className="cv-flow" aria-label="Execution flow editor">
    <div className="cv-panel-header"><Workflow size={17} /><h2>{operation.name}</h2><span className="cv-revision">{revisionLabel}</span></div>
    <div className="cv-flow-body">
      <OperationForm operation={operation} snapshot={snapshot} editable={editable} busy={busy} apply={apply} />
      {flow ? <FlowContent key={`${flow.id}:${props.focusNode ?? ""}:${props.focusField ?? ""}`} {...props} flow={flow} /> : <div className="cv-card">
        <p className="cv-muted">No execution flow defined.</p>
        {editable && <button type="button" className="cv-button cv-primary" disabled={busy} onClick={start}><Plus size={15} /> Create execution flow</button>}
      </div>}
      {editable && <details className="cv-card">
        <summary>Remove operation or flow</summary>
        <div className="cv-actions">
          {flow && <button className="cv-button cv-danger" disabled={busy} type="button" onClick={() => {
            void apply([
              { type: "flow.remove", id: flow.id },
              { type: "operation.update", id: operation.id, changes: { flowId: null } },
            ]);
          }}>Remove execution flow</button>}
          <button className="cv-button cv-danger" disabled={busy} type="button" onClick={async () => {
            if (await apply([{ type: "operation.remove", id: operation.id }])) onRemoveOperation();
          }}>Remove operation</button>
        </div>
      </details>}
    </div>
  </section>;
}
