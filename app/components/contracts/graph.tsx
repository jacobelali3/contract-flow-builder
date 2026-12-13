"use client";

import { Background, Controls, Handle, MarkerType, Position as Anchor, ReactFlow,
  type Edge, type Node, type OnNodesChange, type NodeProps } from "@xyflow/react";
import { useState } from "react";
import { Box, Workflow } from "lucide-react";
import type { Position } from "@/lib/domain/model";

export type DiagramNode = Node<{ name: string; detail: string; kind: string }, "cvNode">;

function GraphNode({ data, selected }: NodeProps<DiagramNode>) {
  const Icon = data.kind === "component" ? Box : Workflow;
  return <div className={`cv-graph-node ${selected ? "cv-selected" : ""}`}>
    <Handle type="target" position={Anchor.Left} isConnectable={false} />
    <div className="cv-node-icon"><Icon size={17} /></div>
    <div><strong>{data.name}</strong><small>{data.detail}</small></div>
    <Handle type="source" position={Anchor.Right} isConnectable={false} />
  </div>;
}

const nodeTypes = { cvNode: GraphNode };
const edgeOptions = { markerEnd: { type: MarkerType.ArrowClosed }, style: { strokeWidth: 1.7 } };

export function Graph({ nodes, edges, selected, onSelect, onEdge, onMove, label }: {
  nodes: DiagramNode[];
  edges: Edge[];
  selected?: string;
  onSelect: (id: string) => void;
  onEdge?: (id: string) => void;
  onMove?: (id: string, position: Position) => void;
  label: string;
}) {
  const [positions, setPositions] = useState<Record<string, Position>>({});
  const displayed = nodes.map((node) => ({
    ...node, position: positions[node.id] ?? node.position, selected: node.id === selected,
    ariaLabel: node.data.name,
  }));
  const handleChanges: OnNodesChange<DiagramNode> = (changes) => {
    const moved = new Set(changes.getByType("position").flatMap((change) => change.position ? [change.id] : []));
    if (!moved.size) return;
    const changed = changes.applyTo(displayed);
    setPositions((previous) => ({
      ...previous, ...Object.fromEntries(changed.filter((node) => moved.has(node.id)).map((node) => [node.id, node.position])),
    }));
  };

  return <div className="cv-graph" role="region" aria-label={label} onKeyDown={(event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const node = (event.target as HTMLElement).closest(".react-flow__node");
    const id = node?.getAttribute("data-id");
    if (id) { event.preventDefault(); onSelect(id); }
  }}>
    <ReactFlow<DiagramNode, Edge>
      nodes={displayed} edges={edges} nodeTypes={nodeTypes} defaultEdgeOptions={edgeOptions}
      nodesConnectable={false} nodesDraggable={Boolean(onMove)} edgesFocusable={Boolean(onEdge)}
      onNodesChange={handleChanges} onNodeClick={(_, node) => onSelect(node.id)}
      onEdgeClick={(_, edge) => onEdge?.(edge.id)}
      onNodeDragStop={(_, node) => {
        onMove?.(node.id, node.position);
      }}
      fitView fitViewOptions={{ padding: 0.32, maxZoom: 1.1 }}
      minZoom={0.15} maxZoom={2} deleteKeyCode={null} proOptions={{ hideAttribution: true }}
    >
      <Background gap={20} size={1} color="#33445b" />
      <Controls showInteractive={false} />
    </ReactFlow>
    {nodes.length === 0 && <div className="cv-graph-empty"><Box size={28} /><p>No components yet</p><span>Add a component in the project explorer.</span></div>}
  </div>;
}
