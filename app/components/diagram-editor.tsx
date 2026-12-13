"use client";

import Link from "next/link";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  MiniMap,
  Handle,
  Position,
  ConnectionMode,
  NodeResizer,
  useReactFlow,
  type NodeProps,
  type Connection,
} from "@xyflow/react";
import {
  Boxes,
  Box,
  Server,
  Globe,
  FileCode2,
  Braces,
  Workflow,
  Database,
  Radio,
  ListChecks,
  Lightbulb,
  ShieldCheck,
  Search,
  Plus,
  ArrowUpRight,
  ChevronDown,
  MousePointer2,
  Hand,
  Undo2,
  Redo2,
  Download,
  Upload,
  Trash2,
  Copy,
  X,
  Minus,
  Maximize,
  Link2,
  Check,
  CircleHelp,
  PanelLeftClose,
  PanelLeftOpen,
  Layers,
  SquareDashed,
  ArrowRight,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import {
  entities,
  relationships,
  colors,
  makeEdge,
  sampleDiagram,
  parseDiagram,
  absolutePosition,
  removeElements,
  STORAGE_KEY,
  type Entity,
  type Relationship,
  type Diagram,
  type DiagramNode,
  type DiagramEdge,
} from "@/lib/diagram";

const icons = {
  Component: Box,
  Service: Server,
  Operation: Globe,
  Contract: FileCode2,
  Field: Braces,
  Transformation: Workflow,
  DataStore: Database,
  Event: Radio,
  Requirement: ListChecks,
  Decision: Lightbulb,
  Constraint: ShieldCheck,
};
const HistoryContext = createContext<() => void>(() => {});
const presets: { label: string; entity: Entity; tech: string }[] = [
  { label: "Database", entity: "DataStore", tech: "PostgreSQL" },
  { label: "Kafka topic", entity: "Event", tech: "Kafka topic" },
  { label: "Kafka listener", entity: "Component", tech: "Kafka consumer" },
  { label: "API", entity: "Operation", tech: "GET /endpoint" },
];

function SystemNode({ data, selected }: NodeProps<DiagramNode>) {
  const Icon = icons[data.entity];
  return (
    <div
      className={`system-node ${selected ? "is-selected" : ""}`}
      style={{ "--node-color": colors[data.entity] } as CSSProperties}
    >
      {[Position.Left, Position.Right, Position.Top, Position.Bottom].map(
        (position) => (
          <Handle
            key={position}
            id={position}
            type="source"
            position={position}
          />
        ),
      )}
      <div className="node-kind">
        <span className="node-icon">
          <Icon size={17} strokeWidth={1.7} />
        </span>
        <span>{data.preset || data.entity}</span>
        <span className="node-dot" />
      </div>
      <div className="node-name">{data.label}</div>
      <div className="node-tech">
        {data.technology || entities[data.entity]}
      </div>
    </div>
  );
}
function BoundaryNode({ data, selected }: NodeProps<DiagramNode>) {
  const checkpoint = useContext(HistoryContext);
  return (
    <div className={`boundary-node ${selected ? "is-selected" : ""}`}>
      <NodeResizer
        onResizeStart={checkpoint}
        minWidth={280}
        minHeight={220}
        isVisible={selected}
        color="#6d7be8"
      />
      <div className="boundary-heading">
        <SquareDashed size={14} />
        <strong>{data.label}</strong>
        <span>BOUNDARY</span>
      </div>
    </div>
  );
}
const nodeTypes = { system: SystemNode, boundary: BoundaryNode };
const initial = sampleDiagram();

function Editor() {
  const [graph, setGraph] = useState<Diagram>(initial);
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  const [selection, setSelection] = useState<{
    type: "node" | "edge";
    id: string;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"elements" | "outline">("elements");
  const [tool, setTool] = useState<"select" | "hand">("select");
  const [relation, setRelation] = useState<Relationship>("DEPENDS_ON");
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [notice, setNotice] = useState("");
  const [help, setHelp] = useState(false);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [historyState, setHistoryState] = useState({ past: 0, future: 0 });
  const history = useRef<{ past: Diagram[]; future: Diagram[] }>({
    past: [],
    future: [],
  });
  const fileInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const flow = useReactFlow<DiagramNode, DiagramEdge>();
  const selectedNode =
    selection?.type === "node"
      ? graph.nodes.find((n) => n.id === selection.id)
      : undefined;
  const selectedEdge =
    selection?.type === "edge"
      ? graph.edges.find((e) => e.id === selection.id)
      : undefined;
  const boundaries = graph.nodes.filter((n) => n.type === "boundary");
  const elements = graph.nodes.filter((n) => n.type !== "boundary");

  function checkpoint() {
    history.current.past = [
      ...history.current.past.slice(-49),
      structuredClone(graphRef.current),
    ];
    history.current.future = [];
    syncHistory();
  }
  function syncHistory() {
    setHistoryState({
      past: history.current.past.length,
      future: history.current.future.length,
    });
  }
  function commit(update: (g: Diagram) => Diagram) {
    checkpoint();
    setGraph((g) => update(g));
  }
  function undo() {
    const previous = history.current.past.pop();
    if (!previous) return;
    history.current.future.push(structuredClone(graphRef.current));
    setGraph(previous);
    setSelection(null);
    syncHistory();
  }
  function redo() {
    const next = history.current.future.pop();
    if (!next) return;
    history.current.past.push(structuredClone(graphRef.current));
    setGraph(next);
    setSelection(null);
    syncHistory();
  }
  function flash(message: string) {
    setNotice(message);
  }

  useEffect(() => {
    try {
      const savedGraph = localStorage.getItem(STORAGE_KEY);
      // Hydrate the legacy sketch from browser storage after server rendering.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (savedGraph) setGraph(parseDiagram(JSON.parse(savedGraph)));
    } catch {
      setNotice(
        "The saved diagram could not be loaded. The example is open instead.",
      );
    }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(graph));
        setSaved(true);
      } catch {
        setSaved(false);
        setNotice(
          "Browser storage is unavailable. Export JSON to keep your work.",
        );
      }
    }, 500);
    // Synchronize the save indicator with the pending storage write.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaved(false);
    return () => clearTimeout(timer);
  }, [graph, loaded]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (loaded) {
      const timer = setTimeout(() => flow.fitView({ padding: "8%" }), 150);
      return () => clearTimeout(timer);
    }
  }, [loaded, flow]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (
        ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) ||
        el.isContentEditable
      )
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        const current = graphRef.current;
        const nodeIds = current.nodes
          .filter(
            (n) =>
              n.selected ||
              (selection?.type === "node" && selection.id === n.id),
          )
          .map((n) => n.id);
        const edgeIds = current.edges
          .filter(
            (edge) =>
              edge.selected ||
              (selection?.type === "edge" && selection.id === edge.id),
          )
          .map((edge) => edge.id);
        if (nodeIds.length || edgeIds.length) {
          commit((g) => removeElements(g, nodeIds, edgeIds));
          setSelection(null);
        }
      } else if (e.key === "Escape") {
        setSelection(null);
        setHelp(false);
        setConnectionOpen(false);
      } else if (e.key.toLowerCase() === "v") setTool("select");
      else if (e.key.toLowerCase() === "h") setTool("hand");
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  });

  function addNode(
    entity: Entity,
    preset = entity as string,
    technology = "",
    position?: { x: number; y: number },
  ) {
    const rect = canvas.current?.getBoundingClientRect();
    const center = flow.screenToFlowPosition({
      x: (rect?.left ?? 0) + (rect?.width ?? 700) / 2,
      y: (rect?.top ?? 0) + (rect?.height ?? 500) / 2,
    });
    const newNode: DiagramNode = {
      id: crypto.randomUUID(),
      type: preset === "Boundary" ? "boundary" : "system",
      position: position ?? center,
      data: {
        label:
          preset === "Boundary"
            ? "New boundary"
            : `New ${preset.toLowerCase()}`,
        entity,
        preset,
        technology,
        description: preset === "Boundary" ? "" : entities[entity],
      },
      ...(preset === "Boundary"
        ? { style: { width: 420, height: 300 }, zIndex: -1 }
        : {}),
    };
    commit((g) => ({
      ...g,
      nodes:
        newNode.type === "boundary"
          ? [newNode, ...g.nodes]
          : [...g.nodes, newNode],
    }));
    setSelection({ type: "node", id: newNode.id });
    setRightOpen(true);
    setTool("select");
  }
  function patchNode(data: Partial<DiagramNode["data"]>) {
    if (!selectedNode) return;
    commit((g) => ({
      ...g,
      nodes: g.nodes.map((n) =>
        n.id === selectedNode.id ? { ...n, data: { ...n.data, ...data } } : n,
      ),
    }));
  }
  function assignBoundary(parentId: string) {
    if (!selectedNode) return;
    const absolute = absolutePosition(selectedNode, graph.nodes);
    const parent = graph.nodes.find((n) => n.id === parentId);
    const position = parent
      ? {
          x: Math.max(
            20,
            Math.min(
              absolute.x - parent.position.x,
              Number(parent.style?.width ?? 420) - 240,
            ),
          ),
          y: Math.max(
            65,
            Math.min(
              absolute.y - parent.position.y,
              Number(parent.style?.height ?? 300) - 125,
            ),
          ),
        }
      : absolute;
    if (parent) {
      const siblings = graph.nodes.filter(
        (n) => n.parentId === parent.id && n.id !== selectedNode.id,
      );
      // Find room for the new member instead of hiding it under an existing node.
      while (
        siblings.some(
          (n) =>
            position.x < n.position.x + 230 &&
            position.x + 230 > n.position.x &&
            position.y < n.position.y + (n.measured?.height ?? 110) + 10 &&
            position.y + (selectedNode.measured?.height ?? 110) + 10 >
              n.position.y,
        )
      ) {
        position.y += 20;
      }
    }
    commit((g) => ({
      ...g,
      nodes: g.nodes.map((n) => {
        if (n.id === selectedNode.id)
          return {
            ...n,
            parentId: parent?.id,
            extent: parent ? "parent" : undefined,
            position,
          };
        if (parent && n.id === parent.id)
          return {
            ...n,
            style: {
              ...n.style,
              height: Math.max(
                Number(n.style?.height ?? 300),
                position.y + (selectedNode.measured?.height ?? 110) + 25,
              ),
            },
          };
        return n;
      }),
    }));
  }
  function connect(connection: Connection) {
    if (
      !connection.source ||
      !connection.target ||
      connection.source === connection.target
    ) {
      flash("Choose two different elements to connect.");
      return;
    }
    if (
      graph.edges.some(
        (e) =>
          e.source === connection.source &&
          e.target === connection.target &&
          e.data?.relationship === relation,
      )
    ) {
      flash("This relationship already exists.");
      return;
    }
    const edge = makeEdge(
      connection.source,
      connection.target,
      relation,
      crypto.randomUUID(),
      connection.sourceHandle ?? "right",
      connection.targetHandle ?? "left",
    );
    commit((g) => ({ ...g, edges: [...g.edges, edge] }));
    setSelection({ type: "edge", id: edge.id });
    setConnectionOpen(false);
  }
  function deleteSelection() {
    if (!selection) return;
    commit((g) =>
      removeElements(
        g,
        selection.type === "node" ? [selection.id] : [],
        selection.type === "edge" ? [selection.id] : [],
      ),
    );
    setSelection(null);
  }
  function duplicate() {
    if (!selectedNode || selectedNode.type === "boundary") return;
    const copy = {
      ...selectedNode,
      id: crypto.randomUUID(),
      position: {
        x: selectedNode.position.x + 25,
        y: selectedNode.position.y + 25,
      },
      selected: false,
      data: { ...selectedNode.data, label: `${selectedNode.data.label} copy` },
    };
    commit((g) => ({ ...g, nodes: [...g.nodes, copy] }));
    setSelection({ type: "node", id: copy.id });
  }
  function exportJSON() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(graph, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${graph.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "diagram"}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    flash("Diagram exported as JSON.");
  }
  async function importJSON(file?: File) {
    if (!file) return;
    try {
      if (file.size > 5_000_000)
        throw new Error("Choose a JSON diagram smaller than 5 MB.");
      const imported = parseDiagram(JSON.parse(await file.text()));
      commit(() => imported);
      setSelection(null);
      setTimeout(() => flow.fitView({ padding: "8%" }), 100);
      flash("Diagram imported.");
    } catch (error) {
      flash(
        error instanceof Error
          ? error.message
          : "Could not import this diagram.",
      );
    }
    if (fileInput.current) fileInput.current.value = "";
  }
  function reset(empty: boolean) {
    if (
      !window.confirm(
        "Replace the current diagram? Export JSON first if you want to keep a separate copy.",
      )
    )
      return;
    commit(() =>
      empty
        ? { version: 1, name: "Untitled system", nodes: [], edges: [] }
        : sampleDiagram(),
    );
    setSelection(null);
    setTimeout(() => flow.fitView({ padding: "8%" }), 100);
  }
  function onDrop(event: DragEvent) {
    event.preventDefault();
    const preset = event.dataTransfer.getData("application/system-sketch");
    if (!preset) return;
    const quick = presets.find((p) => p.label === preset);
    const position = flow.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    if (quick) addNode(quick.entity, quick.label, quick.tech, position);
    else if (preset === "Boundary")
      addNode("Component", "Boundary", "", position);
    else if (Object.hasOwn(entities, preset))
      addNode(preset as Entity, preset, "", position);
  }
  function paletteItem(
    entity: Entity,
    label: string,
    subtitle: string,
    tech = "",
  ) {
    const Icon = icons[entity];
    return (
      <button
        key={label}
        className="palette-item"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("application/system-sketch", label);
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => addNode(entity, label, tech)}
        title={`${subtitle}. Click or drag to add.`}
      >
        <span
          className="palette-icon"
          style={{ color: colors[entity], background: `${colors[entity]}12` }}
        >
          <Icon size={17} />
        </span>
        <span>
          <strong>{label}</strong>
          <small>{subtitle}</small>
        </span>
        <Plus size={13} className="palette-plus" />
      </button>
    );
  }

  return (
    <div className="editor-app">
      <header className="app-header">
        <Link href="/" className="app-brand">
          <span className="brand-mark">
            <Boxes size={22} />
          </span>
          system<span>sketch</span>
          <span className="beta">BETA</span>
        </Link>
        <div className="header-divider" />
        <div className="document-title">
          <input
            aria-label="Diagram name"
            value={graph.name}
            maxLength={200}
            onChange={(e) => {
              const name = e.target.value;
              commit((g) => ({ ...g, name }));
            }}
          />
          <ChevronDown size={13} />
        </div>
        <span className="save-status">
          <span className={saved ? "saved-dot" : "saving-dot"} />
          {saved ? "Saved locally" : "Saving…"}
        </span>
        <div className="header-actions">
          <button
            className="text-button"
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={15} />
            <span>Import</span>
          </button>
          <button className="export-button" onClick={exportJSON}>
            <Download size={15} />
            Export JSON
          </button>
          <button
            className="avatar"
            onClick={() => setHelp(true)}
            title="Editor help"
            aria-label="Editor help"
          >
            <CircleHelp size={19} />
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => void importJSON(e.target.files?.[0])}
        />
      </header>
      <div className="workspace-bar">
        <div>
          <span className="workspace-badge">
            <Layers size={13} /> WORKSPACE
          </span>
          <span className="slash">/</span>
          <span>System architecture</span>
        </div>
        <div className="workspace-right">
          <span className="local-pill">Local workspace</span>
          <button onClick={() => setHelp(true)}>
            <CircleHelp size={14} /> Quick guide
          </button>
        </div>
      </div>
      <div
        className={`editor-body ${!leftOpen ? "left-closed" : ""} ${!rightOpen ? "right-closed" : ""}`}
      >
        {leftOpen && (
          <aside className="left-sidebar">
            <div className="sidebar-tabs">
              <button
                className={tab === "elements" ? "active" : ""}
                onClick={() => setTab("elements")}
              >
                <Boxes size={15} />
                Elements
              </button>
              <button
                className={tab === "outline" ? "active" : ""}
                onClick={() => setTab("outline")}
              >
                <Layers size={15} />
                Outline<span>{elements.length}</span>
              </button>
            </div>
            <div className="search-box">
              <Search size={14} />
              <input
                aria-label="Search elements"
                placeholder={
                  tab === "elements" ? "Search elements…" : "Find in diagram…"
                }
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <kbd>/</kbd>
            </div>
            <div className="palette-scroll">
              {tab === "elements" ? (
                <>
                  <div className="section-label">
                    QUICK ADD<span>Click or drag onto canvas</span>
                  </div>
                  <div className="quick-grid">
                    {presets
                      .filter((p) =>
                        p.label.toLowerCase().includes(query.toLowerCase()),
                      )
                      .map((p) => {
                        const Icon = icons[p.entity];
                        return (
                          <button
                            key={p.label}
                            draggable
                            onDragStart={(e) =>
                              e.dataTransfer.setData(
                                "application/system-sketch",
                                p.label,
                              )
                            }
                            onClick={() => addNode(p.entity, p.label, p.tech)}
                          >
                            <Icon
                              size={20}
                              style={{ color: colors[p.entity] }}
                            />
                            <span>{p.label}</span>
                          </button>
                        );
                      })}
                  </div>
                  <div className="section-label">
                    SYSTEM ELEMENTS<span>{Object.keys(entities).length}</span>
                  </div>
                  {Object.entries(entities)
                    .filter(([key, value]) =>
                      `${key} ${value}`
                        .toLowerCase()
                        .includes(query.toLowerCase()),
                    )
                    .map(([key, value]) =>
                      paletteItem(key as Entity, key, value),
                    )}
                  <div className="section-label boundary-label">STRUCTURE</div>
                  {"boundary".includes(query.toLowerCase()) && (
                    <button
                      className="palette-item"
                      draggable
                      onDragStart={(e) =>
                        e.dataTransfer.setData(
                          "application/system-sketch",
                          "Boundary",
                        )
                      }
                      onClick={() => addNode("Component", "Boundary")}
                    >
                      <span className="palette-icon neutral">
                        <SquareDashed size={18} />
                      </span>
                      <span>
                        <strong>Boundary</strong>
                        <small>Group related elements</small>
                      </span>
                      <Plus size={13} className="palette-plus" />
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="section-label">
                    DIAGRAM OUTLINE<span>{graph.nodes.length} items</span>
                  </div>
                  {graph.nodes
                    .filter((n) =>
                      n.data.label.toLowerCase().includes(query.toLowerCase()),
                    )
                    .map((n) => {
                      const Icon =
                        n.type === "boundary"
                          ? SquareDashed
                          : icons[n.data.entity];
                      return (
                        <button
                          key={n.id}
                          className={`outline-item ${selection?.id === n.id ? "active" : ""}`}
                          style={{ paddingLeft: n.parentId ? 25 : 12 }}
                          onClick={() => {
                            setSelection({ type: "node", id: n.id });
                            setRightOpen(true);
                            void flow.fitView({
                              nodes: [n],
                              padding: "25%",
                              maxZoom: 1.2,
                              duration: 300,
                            });
                          }}
                        >
                          <Icon
                            size={15}
                            style={{ color: colors[n.data.entity] }}
                          />
                          <span>{n.data.label}</span>
                        </button>
                      );
                    })}
                  {graph.nodes.length === 0 && (
                    <p className="small-empty">
                      Your diagram is empty. Add an element to get started.
                    </p>
                  )}
                </>
              )}
            </div>
            <div className="sidebar-tip">
              <span>
                <MousePointer2 size={15} />
              </span>
              <p>
                A place for every moving part.
                <br />
                <small>Drag, connect, and make it clear.</small>
              </p>
            </div>
          </aside>
        )}
        <main className="canvas-area" ref={canvas}>
          <div className="canvas-toolbar">
            <div className="tool-group">
              <button
                title={leftOpen ? "Hide elements" : "Show elements"}
                aria-label="Toggle elements panel"
                onClick={() => setLeftOpen((v) => !v)}
              >
                {leftOpen ? (
                  <PanelLeftClose size={16} />
                ) : (
                  <PanelLeftOpen size={16} />
                )}
              </button>
              <span className="tool-divider" />
              <button
                className={tool === "select" ? "active" : ""}
                onClick={() => setTool("select")}
                title="Select (V)"
                aria-label="Select tool"
              >
                <MousePointer2 size={17} />
              </button>
              <button
                className={tool === "hand" ? "active" : ""}
                onClick={() => setTool("hand")}
                title="Pan (H)"
                aria-label="Pan tool"
              >
                <Hand size={17} />
              </button>
              <span className="tool-divider" />
              <button
                onClick={() => setConnectionOpen((v) => !v)}
                className={connectionOpen ? "active" : ""}
                title="Add relationship"
                aria-label="Add relationship"
              >
                <Link2 size={17} />
              </button>
              <button
                onClick={() => addNode("Component", "Boundary")}
                title="Add boundary"
                aria-label="Add boundary"
              >
                <SquareDashed size={18} />
              </button>
            </div>
            <div className="tool-group">
              <button
                onClick={undo}
                disabled={!historyState.past}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
              >
                <Undo2 size={17} />
              </button>
              <button
                onClick={redo}
                disabled={!historyState.future}
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo"
              >
                <Redo2 size={17} />
              </button>
              <span className="tool-divider" />
              <button
                onClick={() => setRightOpen((v) => !v)}
                title="Toggle properties panel"
                aria-label="Toggle properties panel"
              >
                {rightOpen ? (
                  <PanelRightClose size={16} />
                ) : (
                  <PanelRightOpen size={16} />
                )}
              </button>
            </div>
          </div>
          {connectionOpen && (
            <section className="connection-popover">
              <div className="popover-title">
                <strong>Add a relationship</strong>
                <button
                  aria-label="Close relationship form"
                  onClick={() => setConnectionOpen(false)}
                >
                  <X size={15} />
                </button>
              </div>
              <p>Choose a source, relationship, and target.</p>
              <label>
                From
                <select
                  aria-label="Relationship source"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                >
                  <option value="">Select source…</option>
                  {elements.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.data.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Relationship
                <select
                  value={relation}
                  onChange={(e) => setRelation(e.target.value as Relationship)}
                >
                  {relationships.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label>
                To
                <select
                  aria-label="Relationship target"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">Select target…</option>
                  {elements
                    .filter((n) => n.id !== source)
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.data.label}
                      </option>
                    ))}
                </select>
              </label>
              <button
                className="primary-button"
                disabled={
                  !source ||
                  !target ||
                  source === target ||
                  !elements.some((n) => n.id === source) ||
                  !elements.some((n) => n.id === target)
                }
                onClick={() =>
                  connect({
                    source,
                    target,
                    sourceHandle: "right",
                    targetHandle: "left",
                  })
                }
              >
                <Plus size={14} />
                Create connection
              </button>
            </section>
          )}
          <HistoryContext.Provider value={checkpoint}>
            <ReactFlow<DiagramNode, DiagramEdge>
              nodes={graph.nodes}
              edges={graph.edges}
              nodeTypes={nodeTypes}
              onNodesChange={(changes) =>
                setGraph((g) => ({ ...g, nodes: changes.applyTo(g.nodes) }))
              }
              onEdgesChange={(changes) =>
                setGraph((g) => ({ ...g, edges: changes.applyTo(g.edges) }))
              }
              onConnect={connect}
              connectionMode={ConnectionMode.Loose}
              onNodeDragStart={checkpoint}
              onNodeClick={(_, n) => {
                setSelection({ type: "node", id: n.id });
                setRightOpen(true);
              }}
              onEdgeClick={(_, e) => {
                setSelection({ type: "edge", id: e.id });
                setRightOpen(true);
              }}
              onPaneClick={() => setSelection(null)}
              onBeforeDelete={async ({ nodes, edges }) => {
                commit((g) =>
                  removeElements(
                    g,
                    nodes.map((n) => n.id),
                    edges.map((e) => e.id),
                  ),
                );
                setSelection(null);
                return false;
              }}
              onMove={(_, viewport) => setZoom(viewport.zoom)}
              onDrop={onDrop}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
              }}
              nodesDraggable={tool === "select"}
              panOnDrag={tool === "hand" ? true : [1, 2]}
              selectionOnDrag={tool === "select"}
              minZoom={0.15}
              maxZoom={2}
              fitView
              fitViewOptions={{ padding: "8%" }}
              snapToGrid
              snapGrid={[10, 10]}
              deleteKeyCode={null}
              isValidConnection={(c) => c.source !== c.target}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1.2}
                color="#dce1eb"
              />
              <MiniMap
                position="bottom-right"
                nodeColor={(n) =>
                  n.type === "boundary"
                    ? "#e8ecf4"
                    : colors[n.data.entity as Entity]
                }
                maskColor="rgba(247,249,253,.65)"
                pannable
                zoomable
              />
            </ReactFlow>
          </HistoryContext.Provider>
          {graph.nodes.length === 0 && (
            <div className="empty-canvas">
              <span>
                <Boxes size={30} />
              </span>
              <h2>Every system starts somewhere.</h2>
              <p>Add an element from the palette, then connect the pieces.</p>
              <button
                className="primary-button"
                onClick={() => addNode("Service")}
              >
                <Plus size={15} />
                Add your first service
              </button>
            </div>
          )}
          <div className="canvas-bottom">
            <div className="zoom-controls">
              <button onClick={() => void flow.zoomOut()} aria-label="Zoom out">
                <Minus size={14} />
              </button>
              <button
                className="zoom-value"
                onClick={() => void flow.zoomTo(1)}
                title="Reset to 100%"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button onClick={() => void flow.zoomIn()} aria-label="Zoom in">
                <Plus size={14} />
              </button>
              <span />
              <button
                onClick={() =>
                  void flow.fitView({ padding: "8%", duration: 300 })
                }
                aria-label="Fit diagram"
              >
                <Maximize size={14} />
              </button>
            </div>
            <span className="canvas-hint">
              Drag a handle to connect · Scroll to zoom
            </span>
          </div>
        </main>
        {rightOpen && (
          <aside className="right-sidebar">
            <div className="inspector-header">
              <span>{selection ? "Properties" : "Diagram overview"}</span>
              <button
                onClick={() => {
                  if (selection) setSelection(null);
                  else setRightOpen(false);
                }}
                aria-label="Close properties"
              >
                <X size={15} />
              </button>
            </div>
            <div className="inspector-scroll">
              {selectedNode ? (
                <>
                  <div className="inspector-entity">
                    <span
                      style={{
                        color: colors[selectedNode.data.entity],
                        background: `${colors[selectedNode.data.entity]}12`,
                      }}
                    >
                      {selectedNode.type === "boundary" ? (
                        <SquareDashed size={24} />
                      ) : (
                        (() => {
                          const Icon = icons[selectedNode.data.entity];
                          return <Icon size={24} />;
                        })()
                      )}
                    </span>
                    <h2>
                      {selectedNode.type === "boundary"
                        ? "Boundary"
                        : selectedNode.data.preset}
                    </h2>
                    <p>
                      {selectedNode.type === "boundary"
                        ? "A home for related elements"
                        : entities[selectedNode.data.entity]}
                    </p>
                  </div>
                  <div className="property-section">
                    <label>
                      Name
                      <input
                        aria-label="Element name"
                        value={selectedNode.data.label}
                        maxLength={200}
                        onChange={(e) => patchNode({ label: e.target.value })}
                      />
                    </label>
                    {selectedNode.type !== "boundary" && (
                      <>
                        <label>
                          Node type
                          <select
                            aria-label="Node type"
                            value={selectedNode.data.entity}
                            onChange={(e) =>
                              patchNode({
                                entity: e.target.value as Entity,
                                preset: e.target.value,
                              })
                            }
                          >
                            {Object.keys(entities).map((type) => (
                              <option key={type}>{type}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Technology / specification
                          <input
                            aria-label="Technology"
                            placeholder="e.g. PostgreSQL, REST, Avro"
                            value={selectedNode.data.technology}
                            maxLength={200}
                            onChange={(e) =>
                              patchNode({ technology: e.target.value })
                            }
                          />
                        </label>
                      </>
                    )}
                    <label>
                      Description
                      <textarea
                        aria-label="Element description"
                        value={selectedNode.data.description}
                        placeholder="What does this element do?"
                        maxLength={5000}
                        onChange={(e) =>
                          patchNode({ description: e.target.value })
                        }
                      />
                    </label>
                    {selectedNode.type !== "boundary" && (
                      <label>
                        Boundary
                        <select
                          aria-label="Element boundary"
                          value={selectedNode.parentId ?? ""}
                          onChange={(e) => assignBoundary(e.target.value)}
                        >
                          <option value="">No boundary</option>
                          {boundaries.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.data.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  {selectedNode.type === "boundary" ? (
                    <p className="inspector-note">
                      Drag this boundary to move its elements together. Select
                      it to resize. Deleting it preserves the elements inside.
                    </p>
                  ) : (
                    <div className="property-section">
                      <div className="section-label">
                        CONNECTIONS
                        <span>
                          {
                            graph.edges.filter(
                              (e) =>
                                e.source === selectedNode.id ||
                                e.target === selectedNode.id,
                            ).length
                          }
                        </span>
                      </div>
                      {graph.edges
                        .filter(
                          (e) =>
                            e.source === selectedNode.id ||
                            e.target === selectedNode.id,
                        )
                        .map((e) => (
                          <button
                            key={e.id}
                            className="connection-list-item"
                            onClick={() =>
                              setSelection({ type: "edge", id: e.id })
                            }
                          >
                            <Link2 size={13} />
                            <span>
                              <strong>{e.data?.relationship}</strong>
                              <small>
                                {
                                  graph.nodes.find(
                                    (n) =>
                                      n.id ===
                                      (e.source === selectedNode.id
                                        ? e.target
                                        : e.source),
                                  )?.data.label
                                }
                              </small>
                            </span>
                            <ArrowUpRight size={13} />
                          </button>
                        ))}
                      <button
                        className="add-connection"
                        onClick={() => {
                          setSource(selectedNode.id);
                          setConnectionOpen(true);
                        }}
                      >
                        <Plus size={13} />
                        Add connection
                      </button>
                    </div>
                  )}
                  <div className="element-actions">
                    {selectedNode.type !== "boundary" && (
                      <button onClick={duplicate}>
                        <Copy size={14} />
                        Duplicate
                      </button>
                    )}
                    <button className="danger" onClick={deleteSelection}>
                      <Trash2 size={14} />
                      Delete{" "}
                      {selectedNode.type === "boundary"
                        ? "boundary"
                        : "element"}
                    </button>
                  </div>
                </>
              ) : selectedEdge ? (
                <>
                  <div className="inspector-entity">
                    <span className="neutral">
                      <Link2 size={24} />
                    </span>
                    <h2>Relationship</h2>
                    <p>A directed connection between elements</p>
                  </div>
                  <div className="property-section">
                    <label>
                      Relationship type
                      <select
                        aria-label="Relationship type"
                        value={selectedEdge.data?.relationship}
                        onChange={(e) => {
                          const value = e.target.value as Relationship;
                          commit((g) => ({
                            ...g,
                            edges: g.edges.map((edge) =>
                              edge.id === selectedEdge.id
                                ? makeEdge(
                                    edge.source,
                                    edge.target,
                                    value,
                                    edge.id,
                                    edge.sourceHandle ?? "right",
                                    edge.targetHandle ?? "left",
                                  )
                                : edge,
                            ),
                          }));
                        }}
                      >
                        {relationships.map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Source
                      <div className="endpoint">
                        {
                          graph.nodes.find((n) => n.id === selectedEdge.source)
                            ?.data.label
                        }
                      </div>
                    </label>
                    <div className="direction-arrow">
                      <ArrowRight size={17} />
                    </div>
                    <label>
                      Target
                      <div className="endpoint">
                        {
                          graph.nodes.find((n) => n.id === selectedEdge.target)
                            ?.data.label
                        }
                      </div>
                    </label>
                    <button
                      className="secondary-button"
                      onClick={() =>
                        commit((g) => ({
                          ...g,
                          edges: g.edges.map((e) =>
                            e.id === selectedEdge.id
                              ? makeEdge(
                                  e.target,
                                  e.source,
                                  e.data!.relationship,
                                  e.id,
                                  e.targetHandle ?? "left",
                                  e.sourceHandle ?? "right",
                                )
                              : e,
                          ),
                        }))
                      }
                    >
                      Reverse direction
                    </button>
                  </div>
                  <div className="element-actions">
                    <button className="danger" onClick={deleteSelection}>
                      <Trash2 size={14} />
                      Delete connection
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="overview-visual">
                    <div className="mini-system">
                      <Server size={21} />
                      <span />
                      <Radio size={21} />
                      <span />
                      <Database size={21} />
                    </div>
                    <span className="overview-tag">
                      <span /> SYSTEM DIAGRAM
                    </span>
                    <h2>{graph.name || "Untitled system"}</h2>
                    <p>The big picture, one connection at a time.</p>
                  </div>
                  <div className="diagram-stats">
                    <div>
                      <strong>{elements.length}</strong>
                      <span>Elements</span>
                    </div>
                    <div>
                      <strong>{graph.edges.length}</strong>
                      <span>Connections</span>
                    </div>
                    <div>
                      <strong>{boundaries.length}</strong>
                      <span>Boundaries</span>
                    </div>
                  </div>
                  <div className="property-section">
                    <div className="section-label">ON THIS CANVAS</div>
                    {Object.keys(entities)
                      .filter((type) =>
                        elements.some((n) => n.data.entity === type),
                      )
                      .map((type) => {
                        const Icon = icons[type as Entity];
                        return (
                          <div className="type-count" key={type}>
                            <Icon
                              size={14}
                              style={{ color: colors[type as Entity] }}
                            />
                            <span>{type}</span>
                            <strong>
                              {
                                elements.filter((n) => n.data.entity === type)
                                  .length
                              }
                            </strong>
                          </div>
                        );
                      })}
                  </div>
                  <div className="property-section">
                    <div className="section-label">RELATIONSHIP KEY</div>
                    <div className="legend-item">
                      <span className="legend-line" />
                      Synchronous / structural
                    </div>
                    <div className="legend-item">
                      <span className="legend-line amber" />
                      Event flow
                    </div>
                    <div className="legend-item">
                      <span className="legend-line dashed" />
                      Dependency
                    </div>
                    <p className="inspector-note">
                      Arrows point from the source to the target. Click a line
                      to edit its relationship.
                    </p>
                  </div>
                  <div className="property-section">
                    <div className="section-label">WORKSPACE</div>
                    <button
                      className="workspace-action"
                      onClick={() => reset(true)}
                    >
                      <Plus size={14} />
                      New blank diagram
                    </button>
                    <button
                      className="workspace-action"
                      onClick={() => reset(false)}
                    >
                      <Workflow size={14} />
                      Load example system
                    </button>
                  </div>
                </>
              )}
            </div>
            <div className="inspector-footer">
              <ShieldCheck size={13} />
              Stored in this browser · Export to share
            </div>
          </aside>
        )}
      </div>
      <footer className="statusbar">
        <div>
          <span className="saved-dot" />
          <span>All systems, connected.</span>
        </div>
        <div>
          <span>{elements.length} elements</span>
          <span>{graph.edges.length} connections</span>
          <span className="status-separator" />
          <span>
            Snap to grid <Check size={11} />
          </span>
        </div>
        <button onClick={() => setHelp(true)}>
          <CircleHelp size={12} />
          Help & shortcuts
        </button>
      </footer>
      {notice && (
        <div role="status" className="toast">
          {notice}
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotice("")}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {help && (
        <div className="modal-backdrop" onClick={() => setHelp(false)}>
          <section
            className="help-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Quick guide"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close"
              onClick={() => setHelp(false)}
              aria-label="Close guide"
            >
              <X size={18} />
            </button>
            <span className="guide-icon">
              <Boxes size={28} />
            </span>
            <h2>Make sense of your system.</h2>
            <p>
              Build a shared picture of services, data, and everything in
              between.
            </p>
            <ol>
              <li>
                <strong>Add your elements.</strong> Click or drag from the left
                palette. Use presets for databases, Kafka, and APIs.
              </li>
              <li>
                <strong>Connect the pieces.</strong> Drag between the dots on
                any two nodes, or use the link button. Pick the relationship in
                Properties.
              </li>
              <li>
                <strong>Give it structure.</strong> Add a boundary, then assign
                elements using their Boundary property. Move and resize groups
                together.
              </li>
              <li>
                <strong>Keep your work.</strong> Changes save in this browser.
                Export JSON for a portable copy, and import it to continue
                elsewhere.
              </li>
            </ol>
            <div className="shortcut-list">
              <span>
                <kbd>V</kbd>Select
              </span>
              <span>
                <kbd>H</kbd>Pan
              </span>
              <span>
                <kbd>⌘ / Ctrl Z</kbd>Undo
              </span>
              <span>
                <kbd>Delete</kbd>Remove selection
              </span>
            </div>
            <button
              className="primary-button"
              autoFocus
              onClick={() => setHelp(false)}
            >
              Start sketching <ArrowRight size={15} />
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
export default function DiagramEditor() {
  return (
    <ReactFlowProvider
      initialNodes={initial.nodes}
      initialEdges={initial.edges}
    >
      <Editor />
    </ReactFlowProvider>
  );
}
