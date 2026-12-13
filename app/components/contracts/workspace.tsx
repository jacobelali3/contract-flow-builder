"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Activity, Boxes, Box, ChevronRight, GitBranch, History, PanelLeft, Plus, Settings2, Workflow, X } from "lucide-react";
import { api, ApiError, request } from "@/lib/client/api";
import { getComponentDetail, type Evidence, type ProjectSnapshot } from "@/lib/domain/model";
import type { EditOperation } from "@/lib/domain/operations";
import type { DraftPreview, DraftSummary, ProjectSummary, ReviewView, SnapshotSelector, SnapshotView } from "@/lib/server/types";
import { Graph, type DiagramNode } from "./graph";
import { ComponentInspector } from "./inspector";
import { FlowEditor } from "./flow-editor";
import { Findings, ReviewPanel } from "./review";

export type Apply = (operations: EditOperation[]) => Promise<boolean>;
type View = "architecture" | "flow" | "changes" | "review";
type Selection = { component?: string; operation?: string; definition?: string; node?: string; field?: string };
type Loaded = { baseline: SnapshotView; drafts: DraftSummary[]; draft: DraftPreview | null };
type Pending = { operations: EditOperation[]; id: string; projectId: string; draftId: string; conflict: boolean };
type McpStatus = {
  status: "disabled" | "enabled" | "unavailable";
  endpoint: string;
  projectId?: string;
  scope?: "read" | "draft";
  clientActivity?: { lastTool: string; lastUsedAt: string; outcome: "success" | "error" };
};
const projectKey = "contract-visualiser.active-project";
const revisionKey = (id: string) => `contract-visualiser.active-revision.${id}`;
const message = (error: unknown) => error instanceof Error ? error.message : "Something went wrong.";

function useWorkspace() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState("");
  const [loaded, setLoaded] = useState<Loaded>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState<Pending>();
  const [external, setExternal] = useState<DraftPreview>();
  const [version, setVersion] = useState<number>();
  const [historical, setHistorical] = useState<SnapshotView>();
  const [review, setReview] = useState<ReviewView>();
  const locked = useRef(false);
  const dirtyForms = useRef(new Set<HTMLFormElement>());
  const submittingForm = useRef<HTMLFormElement | null>(null);

  function hasUnsentInputs() {
    for (const form of dirtyForms.current) {
      if (!form.isConnected) dirtyForms.current.delete(form);
    }
    return dirtyForms.current.size > 0;
  }
  const epoch = useRef(0);

  const draft = loaded?.draft ?? null;
  const snapshot = historical?.snapshot ?? draft?.preview.candidate ?? loaded?.baseline.snapshot;
  const selector: SnapshotSelector = historical ? { version: historical.baseVersion }
    : draft ? { draftId: draft.draft.draftId, revision: draft.revision }
      : { version: loaded?.baseline.baseVersion };
  const project = projects.find((item) => item.projectId === projectId);
  const current = Math.max(loaded?.baseline.currentVersion ?? 0, draft?.currentVersion ?? 0);
  const writable = Boolean(draft && draft.draft.status === "open" && draft.draft.baseVersion === current && !historical);
  const clear = () => { setError(""); setStatus(""); };

  async function open(id: string, preferred?: string) {
    const opening = ++epoch.current;
    setProjectId(id);
    setLoaded(undefined);
    setVersion(undefined);
    setHistorical(undefined);
    setPending(undefined);
    setExternal(undefined);
    setReview(undefined);
    dirtyForms.current.clear();
    localStorage.setItem(projectKey, id);
    if (!id) return;
    const [baseline, { drafts }] = await Promise.all([api.snapshot(id), api.drafts(id)]);
    if (epoch.current !== opening) return;
    const savedSelection = preferred ?? localStorage.getItem(revisionKey(id));
    const draftId = savedSelection === "baseline" ? undefined
      : (drafts.find((item) => item.draftId === savedSelection) ?? drafts.find((item) => item.status === "open"))?.draftId;
    const draft = draftId ? await api.preview(id, draftId) : null;
    if (epoch.current === opening) setLoaded({ baseline, drafts, draft });
  }

  async function perform(action: () => Promise<void>) {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    clear();
    try { await action(); return true; }
    catch (error) { setError(message(error)); return false; }
    finally { locked.current = false; setBusy(false); }
  }

  useEffect(() => {
    let disposed = false;
    async function start() {
      try {
        await api.session();
        const { projects } = await api.projects();
        if (disposed) return;
        setProjects(projects);
        const saved = localStorage.getItem(projectKey);
        const initial = projects.find((item) => item.projectId === saved) ?? projects[0];
        if (initial) await open(initial.projectId);
      } catch (error) {
        if (!disposed) setError(message(error));
      } finally {
        if (!disposed) setBusy(false);
      }
    }
    void start();
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    if (!projectId || !loaded) return;
    const controller = new AbortController();
    let polling = false;
    const interval = window.setInterval(async () => {
      if (locked.current || polling) return;
      polling = true;
      try {
        const [baseline, { drafts }] = await Promise.all([
          api.snapshot(projectId, {}, controller.signal), api.drafts(projectId, controller.signal),
        ]);
        if (controller.signal.aborted || locked.current) return;
        let next = draft;
        if (draft) {
          next = await api.preview(projectId, draft.draft.draftId, undefined, controller.signal);
          if (controller.signal.aborted || locked.current) return;
          if (next.revision !== draft.revision && (pending || hasUnsentInputs())) {
            setExternal(next);
            next = draft;
          } else if (next.revision !== draft.revision) {
            setExternal(undefined);
            setStatus(`Draft updated to revision ${next.revision}.`);
          }
        }
        if (baseline.baseVersion !== loaded.baseline.baseVersion
          || JSON.stringify(drafts) !== JSON.stringify(loaded.drafts)
          || next?.revision !== draft?.revision || next?.review?.status !== draft?.review?.status
          || next?.review?.reviewId !== draft?.review?.reviewId) {
          setLoaded({ baseline, drafts, draft: next });
        }
      } catch { /* The next poll can recover after a connection interruption. */ }
      finally { polling = false; }
    }, 3000);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, [projectId, loaded, draft, pending]);

  useEffect(() => {
    const id = draft?.review?.reviewId;
    if (!id) return;
    const controller = new AbortController();
    api.review(projectId, id, controller.signal).then(setReview).catch((error) => {
      if (!controller.signal.aborted) setError(message(error));
    });
    return () => controller.abort();
  }, [projectId, draft?.review?.reviewId, draft?.review?.status]);

  function saveDraft(value: DraftPreview) {
    setHistorical(undefined);
    setVersion(undefined);
    setLoaded((previous) => previous && ({
      ...previous, draft: value,
      drafts: [value.draft, ...previous.drafts.filter((item) => item.draftId !== value.draft.draftId)],
    }));
    localStorage.setItem(revisionKey(projectId), value.draft.draftId);
  }

  async function apply(operations: EditOperation[]) {
    if (!draft || !writable || pending) return false;
    const edit = { operations, id: crypto.randomUUID(), projectId, draftId: draft.draft.draftId, conflict: false };
    const form = submittingForm.current;
    submittingForm.current = null;
    return perform(async () => {
      try {
        const result = await api.apply(projectId, draft.draft, operations, edit.id);
        saveDraft(result);
        if (form) dirtyForms.current.delete(form);
        setExternal(undefined);
        setStatus(`Saved draft revision ${result.revision}.`);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status === 409 || error.status >= 500) {
          setPending({ ...edit, conflict: error instanceof ApiError && error.status === 409 });
        }
        throw error;
      }
    });
  }

  async function recover() {
    if (!pending || pending.projectId !== projectId || pending.draftId !== draft?.draft.draftId) return false;
    return perform(async () => {
      const expected = pending.conflict ? (await api.preview(projectId, pending.draftId)).draft : draft.draft;
      const id = pending.conflict ? crypto.randomUUID() : pending.id;
      try {
        const result = await api.apply(projectId, expected, pending.operations, id);
        saveDraft(result);
        setPending(undefined);
        setExternal(undefined);
        setStatus(`Saved draft revision ${result.revision}.`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) setPending({ ...pending, conflict: true });
        throw error;
      }
    });
  }

  function createProject(name: string) {
    return perform(async () => {
      const created = await api.createProject(name);
      setProjects((previous) => [...previous, created]);
      await open(created.projectId, "baseline");
    });
  }

  function selectRevision(choice: string) {
    return perform(async () => {
      if (pending) throw new Error("Resolve the retained edit before changing revisions.");
      setExternal(undefined);
      setReview(undefined);
      if (choice === "baseline") {
        const baseline = await api.snapshot(projectId);
        setLoaded((previous) => previous && ({ ...previous, baseline, draft: null }));
        setVersion(undefined);
        setHistorical(undefined);
        localStorage.setItem(revisionKey(projectId), choice);
      } else if (choice.startsWith("version:")) {
        const requested = Number(choice.slice("version:".length));
        setHistorical(await api.snapshot(projectId, { version: requested }));
        setVersion(requested);
      } else {
        saveDraft(await api.preview(projectId, choice));
      }
    });
  }

  function createDraft() {
    return perform(async () => {
      if (!loaded || pending) return;
      const result = await api.createDraft(projectId, historical?.baseVersion ?? current);
      setReview(undefined);
      saveDraft(result);
      setStatus("Draft created.");
    });
  }

  function rebuild() {
    return perform(async () => {
      if (!draft) return;
      const result = await api.rebuild(projectId, draft.draft);
      saveDraft(result);
      setStatus(`Rebuilt revision ${result.revision}.`);
    });
  }

  function submit() {
    return perform(async () => {
      if (!draft) return;
      const review = await api.submit(projectId, draft.draft);
      saveDraft({ ...draft, review });
      setReview(review);
      setStatus(`Revision ${review.revision} submitted for review.`);
    });
  }

  function decide(action: "approve" | "reject") {
    return perform(async () => {
      if (!review) return;
      const result = await api.decide(review, action);
      setReview(result);
      const [baseline, { drafts }] = await Promise.all([api.snapshot(projectId), api.drafts(projectId)]);
      const next = action === "approve" ? null : await api.preview(projectId, review.draftId);
      setLoaded({ baseline, drafts, draft: next });
      if (action === "approve") localStorage.setItem(revisionKey(projectId), "baseline");
      setStatus(action === "approve" ? `Published approved version ${result.publishedVersion}.` : "Review rejected. The draft is open for edits.");
    });
  }

  return {
    project, projects, loaded, current, writable, projectId, busy, error, status, pending, external, draft, snapshot,
    selector, review, version, historical, apply, recover, createProject, selectRevision, createDraft, rebuild, submit, decide,
    trackInput: (target: EventTarget) => {
      if (!(target instanceof Element)) return;
      const form = target.closest("form");
      if (form) dirtyForms.current.add(form);
    },
    trackSubmit: (form: HTMLFormElement) => { submittingForm.current = form; },
    loadExternal: () => {
      if (!external || pending) return;
      saveDraft(external);
      setExternal(undefined);
      setStatus(`Loaded external revision ${external.revision}. Review any unsent inputs before saving.`);
    },
    selectProject: (id: string) => perform(() => open(id)),
    discardPending: () => {
      if (external) saveDraft(external);
      setPending(undefined);
      setExternal(undefined);
      clear();
    },
  };
}

function NewProject({ onCreate, disabled }: { onCreate: (name: string) => Promise<boolean>; disabled: boolean }) {
  const [name, setName] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim() && await onCreate(name.trim())) setName("");
  }
  return <form className="cv-form cv-inline" onSubmit={submit}>
    <label>Project name<input required value={name} maxLength={400} onChange={(event) => setName(event.target.value)} placeholder="New project" /></label>
    <button type="submit" className="cv-button cv-primary" disabled={disabled || !name.trim()}><Plus size={15} /> Create project</button>
  </form>;
}

function AddComponent({ apply, disabled, onSelect }: { apply: Apply; disabled: boolean; onSelect: (id: string) => void }) {
  const [name, setName] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    const id = crypto.randomUUID();
    if (await apply([{ type: "component.create", component: { id, name: name.trim() } }])) {
      setName("");
      onSelect(id);
    }
  }
  return <form className="cv-form" onSubmit={submit}>
    <label>Component name<input required value={name} placeholder="Component name" maxLength={400} onChange={(event) => setName(event.target.value)} /></label>
    <button className="cv-button" disabled={disabled || !name.trim()}><Plus size={15} /> Add component</button>
  </form>;
}

function Architecture({ snapshot, selected, onSelect, onDefinition, move }: {
  snapshot: ProjectSnapshot; selected?: string; onSelect: (id: string) => void;
  onDefinition: (componentId: string, definitionId: string) => void; move?: (id: string, position: { x: number; y: number }) => void;
}) {
  const operations = new Map(snapshot.operations.map((item) => [item.id, item]));
  const counts = new Map<string, number>();
  for (const contract of snapshot.contracts) counts.set(contract.componentId, (counts.get(contract.componentId) ?? 0) + 1);
  const nodes: DiagramNode[] = snapshot.components.map((item, index) => ({
    id: item.id, type: "cvNode", position: snapshot.layout.components[item.id] ?? { x: (index % 3) * 260, y: Math.floor(index / 3) * 130 },
    data: { name: item.name, detail: `${counts.get(item.id) ?? 0} contracts`, kind: "component" },
  }));
  const calls = snapshot.flows.flatMap((flow) => {
    const source = operations.get(flow.operationId);
    return flow.nodes.flatMap((node) => {
      const target = node.kind === "call" ? operations.get(node.providerOperationId) : undefined;
      return source && target && source.componentId !== target.componentId
        ? [{ id: node.id, source: source.componentId, target: target.componentId, label: target.name, targetOperation: target.id }]
        : [];
    });
  });
  return <Graph nodes={nodes} edges={calls} selected={selected} onSelect={onSelect} onMove={move} label="Architecture canvas"
    onEdge={(id) => {
      const call = calls.find((item) => item.id === id);
      if (!call) return;
      const contract = snapshot.contracts.find((item) => item.componentId === call.target && item.operationIds.includes(call.targetOperation));
      if (contract) onDefinition(call.target, contract.id);
      else onSelect(call.target);
    }} />;
}

export default function ContractWorkspace() {
  const workspace = useWorkspace();
  const { snapshot, writable, draft, busy, pending } = workspace;
  const [view, setView] = useState<View>("architecture");
  const [selection, setSelection] = useState<Selection>({});
  const [showCreate, setShowCreate] = useState(false);
  const [mcp, setMcp] = useState<McpStatus>();
  const [settings, setSettings] = useState(false);
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpError, setMcpError] = useState("");
  const componentButtons = useRef(new Map<string, HTMLButtonElement>());
  const detail = snapshot && selection.component ? getComponentDetail(snapshot, selection.component) : undefined;
  const operation = snapshot?.operations.find((item) => item.id === selection.operation);
  const revisionLabel = workspace.historical ? `Approved v${workspace.historical.baseVersion}`
    : draft ? `Draft r${draft.revision} · from v${draft.draft.baseVersion}` : `Approved v${workspace.current}`;
  const editable = writable && !busy && !pending;

  useEffect(() => {
    if (!settings || mcpBusy || busy) return;
    const controller = new AbortController();
    const update = () => request<McpStatus>("/api/mcp/status", undefined, controller.signal).then(setMcp).catch(() => {
      if (!controller.signal.aborted) setMcp({ status: "unavailable", endpoint: "/api/mcp" });
    });
    void update();
    const timer = window.setInterval(update, 3000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [settings, mcpBusy, busy]);

  function chooseComponent(id: string, definition?: string) {
    setSelection({ component: id, definition });
    setView("architecture");
  }

  function chooseOperation(id: string) {
    const item = snapshot?.operations.find((item) => item.id === id);
    if (!item) return;
    setSelection({ component: item.componentId, operation: id });
    setView("flow");
  }

  function follow(evidence: Evidence) {
    const flow = snapshot?.flows.find((item) => item.id === evidence.flowId);
    const operation = snapshot?.operations.find((item) => item.id === (evidence.operationId ?? flow?.operationId));
    if (operation && (evidence.flowId || evidence.nodeId || evidence.fieldId)) {
      setSelection({ component: operation.componentId, operation: operation.id, node: evidence.nodeId, field: evidence.fieldId });
      setView("flow");
      return;
    }
    const definition = snapshot?.contracts.find((item) => item.id === evidence.contractId)
      ?? snapshot?.schemas.find((item) => item.id === evidence.schemaId);
    const component = evidence.componentId ?? definition?.componentId ?? operation?.componentId;
    if (component) chooseComponent(component, definition?.id);
  }

  const tabs: { id: View; label: string; icon: ReactNode; disabled?: boolean }[] = [
    { id: "architecture", label: "Architecture", icon: <Boxes size={16} /> },
    { id: "flow", label: "Execution flow", icon: <Workflow size={16} />, disabled: !operation },
    { id: "changes", label: "Changes", icon: <Activity size={16} />, disabled: !draft },
    { id: "review", label: "Review", icon: <History size={16} />, disabled: !draft && !workspace.review },
  ];

  async function disconnectMcp() {
    setMcpBusy(true);
    setMcpError("");
    try { setMcp(await request<McpStatus>("/api/mcp/status", {})); }
    catch (error) { setMcpError(message(error)); }
    finally { setMcpBusy(false); }
  }

  return <main className="cv-app">
    <header className="cv-top">
      <div className="cv-brand"><div className="cv-logo"><Boxes size={22} /></div><h1>Contract Visualiser</h1></div>
      <nav aria-label="Workspace views">{tabs.map((tab) =>
        <button key={tab.id} type="button" className={view === tab.id ? "cv-active" : ""} aria-current={view === tab.id ? "page" : undefined}
          onClick={() => setView(tab.id)} disabled={tab.disabled}>{tab.icon}{tab.label}</button>)}</nav>
      <button type="button" className="cv-button cv-icon" aria-label="MCP settings" aria-expanded={settings} onClick={() => setSettings(!settings)}>
        <Settings2 size={18} /><span>MCP</span>
      </button>
    </header>

    {settings && <section className="cv-settings cv-card" aria-label="MCP settings">
      <div className="cv-line"><h2>External client access</h2><button type="button" aria-label="Close MCP settings" onClick={() => setSettings(false)}><X size={18} /></button></div>
      <p>Endpoint status <strong>{mcp?.status ?? "checking"}</strong></p>
      <p><code>{mcp?.endpoint ?? "/api/mcp"}</code></p>
      {mcp?.projectId && <p>Project <code>{mcp.projectId}</code></p>}
      {mcp?.scope && <p>Scope <strong>{mcp.scope}</strong></p>}
      {mcp && <p>Client activity {mcp.clientActivity
        ? <><strong>{mcp.clientActivity.lastTool}</strong> · {mcp.clientActivity.outcome} · <time dateTime={mcp.clientActivity.lastUsedAt}>{new Date(mcp.clientActivity.lastUsedAt).toLocaleString()}</time></>
        : "No recent activity"}</p>}
      {mcpError && <p className="cv-invalid" role="alert">{mcpError}</p>}
      {mcp?.status === "enabled" && <div><button className="cv-button" disabled={mcpBusy} type="button" onClick={() => { void disconnectMcp(); }}>Disconnect client</button></div>}
    </section>}

    <div className="cv-toolbar">
      <label>Project<select value={workspace.projectId} disabled={busy || Boolean(pending)} onChange={(event) => {
        setSelection({}); setView("architecture"); void workspace.selectProject(event.target.value);
      }}>
        {!workspace.projectId && <option value="">Select a project</option>}
        {workspace.projects.map((item) => <option key={item.projectId} value={item.projectId}>{item.name}</option>)}
      </select></label>
      <button type="button" className="cv-button" aria-expanded={showCreate} onClick={() => setShowCreate(!showCreate)}><Plus size={15} /> New project</button>
      {workspace.loaded && <>
        <label>Revision<select value={workspace.version !== undefined ? `version:${workspace.version}` : draft?.draft.draftId ?? "baseline"}
          disabled={busy || Boolean(pending)} onChange={(event) => { setView("architecture"); void workspace.selectRevision(event.target.value); }}>
          <option value="baseline">Approved v{workspace.current}</option>
          {Array.from({ length: workspace.current }, (_, index) => <option key={index} value={`version:${index}`}>Approved v{index}</option>)}
          {workspace.loaded.drafts.map((item) => <option key={item.draftId} value={item.draftId}>
            Draft {item.draftId.slice(0, 7)} · r{item.revision} · v{item.baseVersion}{item.status === "published" ? " · published" : ""}
          </option>)}
        </select></label>
        <button className={draft ? "cv-button" : "cv-button cv-primary"} type="button" disabled={busy || Boolean(pending)}
          onClick={() => { setView("architecture"); void workspace.createDraft(); }}><GitBranch size={15} /> Create draft</button>
        {draft && <button className="cv-button" type="button" disabled={!editable} onClick={() => { void workspace.rebuild(); }}>Rebuild</button>}
      </>}
      {workspace.status && <span className="cv-save" role="status">{workspace.status}</span>}
    </div>

    {workspace.error && <div className="cv-banner cv-error" role="alert">{workspace.error}</div>}
    {workspace.external && !pending && <div className="cv-banner" role="status">
      <span>External draft revision {workspace.external.revision} is available. Your unsent inputs are retained in revision {draft?.revision}.</span>
      <button className="cv-button" type="button" disabled={busy} onClick={workspace.loadExternal}>Load latest and keep inputs</button>
    </div>}
    {pending && <div className="cv-banner" role="status">
      <span>{pending.conflict || workspace.external ? "The draft has changed. Your edit is retained." : "This edit is retained for retry."}</span>
      <button className="cv-button" disabled={busy} onClick={() => { void workspace.recover(); }} type="button">
        {pending.conflict || workspace.external ? "Reload and reapply edit" : "Retry retained edit"}
      </button>
      <button className="cv-button" disabled={busy} onClick={workspace.discardPending} type="button">Discard retained edit</button>
    </div>}
    {draft && draft.draft.baseVersion !== workspace.current && draft.draft.status === "open" &&
      <div className="cv-banner" role="status">Approved v{workspace.current} is current. Create a draft from it to continue editing.</div>}
    {showCreate && snapshot && <section className="cv-create-project"><NewProject disabled={busy || Boolean(pending)}
      onCreate={async (name) => { const ok = await workspace.createProject(name); if (ok) { setShowCreate(false); setSelection({}); setView("architecture"); } return ok; }} /></section>}

    {!snapshot ? <section className="cv-welcome">
      <div className="cv-welcome-inner"><div className="cv-logo"><Boxes size={26} /></div><h2>{busy ? "Opening workspace…" : workspace.projectId ? "Project unavailable" : "Create a project"}</h2>
        {!busy && <><p>Model components and execution flows in a local project.</p>
          <NewProject onCreate={workspace.createProject} disabled={busy} /></>}
      </div>
    </section> : <div className="cv-workspace" onChangeCapture={(event) => workspace.trackInput(event.target)}
      onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest(".cv-field-editor button")) workspace.trackInput(event.target);
      }}
      onSubmitCapture={(event) => {
        if (event.target instanceof HTMLFormElement) workspace.trackSubmit(event.target);
      }}>
      <aside className="cv-explorer" aria-label="Project explorer">
        <div className="cv-panel-header"><PanelLeft size={16} /><h2>Project explorer</h2></div>
        <p className="cv-project-name">{workspace.project?.name}</p>
        <div className="cv-section-title"><span>Components</span><span>{snapshot.components.length}</span></div>
        <ul className="cv-explorer-list">
          {snapshot.components.map((item) => <li key={item.id}>
            <button ref={(element) => { if (element) componentButtons.current.set(item.id, element); else componentButtons.current.delete(item.id); }}
              type="button" className={item.id === selection.component ? "cv-active" : ""} aria-pressed={item.id === selection.component}
              onClick={() => chooseComponent(item.id)}><Box size={16} /><span>{item.name}</span><ChevronRight size={13} /></button>
            {item.id === selection.component && snapshot.operations.filter((operation) => operation.componentId === item.id).map((operation) =>
              <button type="button" className="cv-explorer-operation" key={operation.id} onClick={() => chooseOperation(operation.id)}>
                <Workflow size={14} /><span>{operation.name}</span>
              </button>)}
          </li>)}
        </ul>
        {writable && <AddComponent key={workspace.projectId} apply={workspace.apply} disabled={!editable} onSelect={chooseComponent} />}
        {!draft && <p className="cv-muted">Create a draft to edit the architecture.</p>}
        <Link href="/sketch" className="cv-sketch-link">Open System Sketch</Link>
      </aside>
      <div className={`cv-main cv-view-${view}`}>
        {(view === "architecture" || (view === "flow" && !operation)) &&
          <section className="cv-canvas" aria-label="Architecture">
            <div className="cv-panel-header"><Boxes size={17} /><h2>Architecture</h2><span className="cv-revision">{revisionLabel}</span></div>
            <Architecture key={`${workspace.projectId}:${workspace.version ?? draft?.draft.draftId ?? "baseline"}`} snapshot={snapshot} selected={detail?.component.id} onSelect={chooseComponent} onDefinition={chooseComponent}
              move={editable ? (id, position) => { void workspace.apply([{ type: "layout.set", kind: "component", id, position }]); } : undefined} />
          </section>}
        {view === "flow" && operation && <FlowEditor key={operation.id} snapshot={snapshot} operation={operation} editable={writable}
          busy={!editable} apply={workspace.apply} revisionLabel={revisionLabel} focusNode={selection.node} focusField={selection.field}
          onRemoveOperation={() => chooseComponent(operation.componentId)} />}
        {view === "changes" && draft && <Findings preview={draft.preview} onFollow={follow} revisionLabel={revisionLabel} />}
        {view === "review" && <ReviewPanel draft={draft} review={workspace.review} onFollow={follow}
          canEdit={editable} busy={busy || Boolean(pending)} submit={workspace.submit} decide={workspace.decide} />}
      </div>
      {view === "architecture" && <aside className="cv-inspector" aria-label="Component inspector">
        <div className="cv-panel-header"><Box size={17} /><h2>Component inspector</h2>
          {detail && <button type="button" aria-label="Close component inspector" onClick={() => {
            setSelection({}); componentButtons.current.get(detail.component.id)?.focus();
          }}><X size={17} /></button>}
        </div>
        {detail ? <ComponentInspector key={detail.component.id} detail={detail} snapshot={snapshot} selector={workspace.selector}
          editable={writable} busy={!editable} apply={workspace.apply} revisionLabel={revisionLabel}
          focusDefinition={selection.definition} onDefinition={chooseComponent} onOperation={chooseOperation} />
          : <div className="cv-inspector-empty"><Box size={24} /><p>Select a component to inspect its contracts and schemas.</p></div>}
      </aside>}
    </div>}
  </main>;
}
