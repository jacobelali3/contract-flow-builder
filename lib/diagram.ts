import type { Node, Edge } from "@xyflow/react";

export const entities = {
  Component: "Logical software component",
  Service: "Deployable service",
  Operation: "API endpoint or callable operation",
  Contract: "Interface specification",
  Field: "Individual input or output property",
  Transformation: "Business logic or data manipulation",
  DataStore: "Database or persistent storage",
  Event: "Asynchronous message",
  Requirement: "Business requirement",
  Decision: "Architectural decision",
  Constraint: "Technical or business restriction",
} as const;
export type Entity = keyof typeof entities;
export const relationships = [
  "EXPOSES",
  "REQUIRES",
  "PRODUCES",
  "CONSUMES",
  "READS_FROM",
  "DERIVED_FROM",
  "TRANSFORMS",
  "DEPENDS_ON",
] as const;
export type Relationship = (typeof relationships)[number];
export type NodeData = {
  label: string;
  entity: Entity;
  description: string;
  technology: string;
  preset: string;
};
export type DiagramNode = Node<NodeData>;
export type DiagramEdge = Edge<{ relationship: Relationship }>;
export type Diagram = {
  version: 1;
  name: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
};
export const STORAGE_KEY = "system-sketch:v1";
export const colors: Record<Entity, string> = {
  Component: "#7181a4",
  Service: "#5c71e6",
  Operation: "#468ac6",
  Contract: "#9c71cf",
  Field: "#a18163",
  Transformation: "#cc8c38",
  DataStore: "#3c9d8b",
  Event: "#c58b36",
  Requirement: "#788a4d",
  Decision: "#bd759a",
  Constraint: "#cc7770",
};
export function makeEdge(
  source: string,
  target: string,
  relationship: Relationship,
  id = crypto.randomUUID(),
  sourceHandle = "right",
  targetHandle = "left",
): DiagramEdge {
  const color =
    relationship === "PRODUCES" || relationship === "CONSUMES"
      ? "#bd914c"
      : "#8b9ab5";
  return {
    id,
    source,
    target,
    sourceHandle,
    targetHandle,
    type: "smoothstep",
    data: { relationship },
    label: relationship,
    markerEnd: { type: "arrowclosed", color, width: 15, height: 15 },
    style: {
      stroke: color,
      strokeWidth: 1.5,
      ...(relationship === "DEPENDS_ON" || relationship === "REQUIRES"
        ? { strokeDasharray: "5 4" }
        : {}),
    },
    labelStyle: {
      fill: "#75829a",
      fontSize: 9,
      fontWeight: 600,
      letterSpacing: 0.5,
    },
    labelBgStyle: { fill: "#fbfcfe", fillOpacity: 0.96 },
    labelBgPadding: [7, 5],
    labelBgBorderRadius: 4,
  };
}
export function sampleDiagram(): Diagram {
  const boundary = (
    id: string,
    label: string,
    x: number,
    width: number,
  ): DiagramNode => ({
    id,
    type: "boundary",
    position: { x, y: 30 },
    style: { width, height: 590 },
    data: {
      label,
      entity: "Component",
      description: "Service ownership boundary",
      technology: "DOMAIN",
      preset: "Boundary",
    },
    zIndex: -1,
  });
  const node = (
    id: string,
    label: string,
    entity: Entity,
    x: number,
    y: number,
    parentId: string,
    technology: string,
    preset = entity as string,
  ): DiagramNode => ({
    id,
    type: "system",
    position: { x, y },
    parentId,
    extent: "parent",
    data: { label, entity, technology, preset, description: entities[entity] },
  });
  return {
    version: 1,
    name: "Order platform",
    nodes: [
      boundary("commerce", "Commerce", 30, 550),
      boundary("streaming", "Event streaming", 630, 280),
      boundary("fulfilment", "Fulfilment", 960, 280),
      node(
        "api",
        "Create order",
        "Operation",
        30,
        90,
        "commerce",
        "POST /v1/orders",
        "API",
      ),
      node(
        "order",
        "Order service",
        "Service",
        300,
        90,
        "commerce",
        "Node.js · REST",
      ),
      node(
        "contract",
        "Order contract",
        "Contract",
        30,
        280,
        "commerce",
        "OpenAPI 3.1",
      ),
      node(
        "db",
        "Orders database",
        "DataStore",
        300,
        280,
        "commerce",
        "PostgreSQL",
        "Database",
      ),
      node("field", "orderId", "Field", 30, 465, "commerce", "UUID · required"),
      node(
        "topic",
        "order.created",
        "Event",
        30,
        90,
        "streaming",
        "Kafka topic",
        "Kafka topic",
      ),
      node(
        "schema",
        "OrderCreated",
        "Contract",
        30,
        330,
        "streaming",
        "Avro schema",
      ),
      node(
        "listener",
        "Order listener",
        "Component",
        30,
        90,
        "fulfilment",
        "Kafka consumer",
        "Kafka listener",
      ),
      node(
        "transform",
        "Prepare shipment",
        "Transformation",
        30,
        330,
        "fulfilment",
        "Order → Shipment",
      ),
    ],
    edges: [
      makeEdge("order", "api", "EXPOSES", "e1", "left", "right"),
      makeEdge("api", "contract", "REQUIRES", "e2", "bottom", "top"),
      makeEdge("order", "db", "READS_FROM", "e3", "bottom", "top"),
      makeEdge("order", "topic", "PRODUCES", "e4"),
      makeEdge("listener", "topic", "CONSUMES", "e5", "left", "right"),
      makeEdge("topic", "schema", "DERIVED_FROM", "e6", "bottom", "top"),
      makeEdge("listener", "transform", "TRANSFORMS", "e7", "bottom", "top"),
      makeEdge("contract", "field", "EXPOSES", "e8", "bottom", "top"),
    ],
  };
}

export function absolutePosition(node: DiagramNode, nodes: DiagramNode[]) {
  const parent = nodes.find((n) => n.id === node.parentId);
  return {
    x: node.position.x + (parent?.position.x ?? 0),
    y: node.position.y + (parent?.position.y ?? 0),
  };
}
export function removeElements(
  graph: Diagram,
  nodeIds: string[],
  edgeIds: string[],
): Diagram {
  // Removing a boundary keeps its members in place on the canvas.
  return {
    ...graph,
    nodes: graph.nodes
      .filter((n) => !nodeIds.includes(n.id))
      .map((n) =>
        n.parentId && nodeIds.includes(n.parentId)
          ? {
              ...n,
              position: absolutePosition(n, graph.nodes),
              parentId: undefined,
              extent: undefined,
            }
          : n,
      ),
    edges: graph.edges.filter(
      (e) =>
        !edgeIds.includes(e.id) &&
        !nodeIds.includes(e.source) &&
        !nodeIds.includes(e.target),
    ),
  };
}

export function parseDiagram(value: unknown): Diagram {
  const fail = (): never => {
    throw new Error(
      "Invalid diagram. Import a System Sketch JSON export with valid nodes and relationships.",
    );
  };
  if (!value || typeof value !== "object") return fail();
  const g = value as Record<string, unknown>;
  if (
    g.version !== 1 ||
    typeof g.name !== "string" ||
    !Array.isArray(g.nodes) ||
    !Array.isArray(g.edges) ||
    g.nodes.length > 2000 ||
    g.edges.length > 10000
  )
    return fail();
  const ids = new Set<string>();
  const nodes: DiagramNode[] = g.nodes.map((raw: unknown) => {
    if (!raw || typeof raw !== "object") return fail();
    const n = raw as Record<string, unknown>;
    const d = n.data as Record<string, unknown> | undefined;
    const p = n.position as Record<string, unknown> | undefined;
    if (
      typeof n.id !== "string" ||
      !n.id ||
      ids.has(n.id) ||
      !["boundary", "system"].includes(String(n.type)) ||
      !d ||
      typeof d.label !== "string" ||
      !Object.hasOwn(entities, String(d.entity)) ||
      !p ||
      typeof p.x !== "number" ||
      typeof p.y !== "number" ||
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y)
    )
      return fail();
    ids.add(n.id);
    const node: DiagramNode = {
      id: n.id,
      type: String(n.type),
      position: { x: p.x, y: p.y },
      data: {
        label: d.label.slice(0, 200),
        entity: d.entity as Entity,
        description:
          typeof d.description === "string" ? d.description.slice(0, 5000) : "",
        technology:
          typeof d.technology === "string" ? d.technology.slice(0, 200) : "",
        preset:
          typeof d.preset === "string"
            ? d.preset.slice(0, 100)
            : String(d.entity),
      },
    };
    if (node.type === "boundary") {
      const style = n.style as Record<string, unknown> | undefined;
      node.style = {
        width:
          typeof style?.width === "number" && Number.isFinite(style.width)
            ? Math.max(280, Math.min(5000, style.width))
            : 400,
        height:
          typeof style?.height === "number" && Number.isFinite(style.height)
            ? Math.max(220, Math.min(5000, style.height))
            : 300,
      };
      node.zIndex = -1;
    } else if (n.parentId !== undefined) {
      if (typeof n.parentId !== "string") return fail();
      node.parentId = n.parentId;
      node.extent = "parent";
    }
    return node;
  });
  for (const n of nodes)
    if (
      n.parentId &&
      !nodes.some((p) => p.id === n.parentId && p.type === "boundary")
    )
      return fail();
  const edgeIds = new Set<string>();
  const handles = ["left", "right", "top", "bottom"];
  const edges = g.edges.map((raw: unknown) => {
    if (!raw || typeof raw !== "object") return fail();
    const e = raw as Record<string, unknown>;
    const data = e.data as Record<string, unknown> | undefined;
    if (
      typeof e.id !== "string" ||
      edgeIds.has(e.id) ||
      typeof e.source !== "string" ||
      typeof e.target !== "string" ||
      !ids.has(e.source) ||
      !ids.has(e.target) ||
      e.source === e.target ||
      !relationships.includes(data?.relationship as Relationship) ||
      nodes.some(
        (n) =>
          n.type === "boundary" && (n.id === e.source || n.id === e.target),
      )
    )
      return fail();
    edgeIds.add(e.id);
    return makeEdge(
      e.source,
      e.target,
      data!.relationship as Relationship,
      e.id,
      handles.includes(String(e.sourceHandle))
        ? String(e.sourceHandle)
        : "right",
      handles.includes(String(e.targetHandle))
        ? String(e.targetHandle)
        : "left",
    );
  });
  return {
    version: 1,
    name: g.name.slice(0, 200),
    nodes: [
      ...nodes.filter((n) => n.type === "boundary"),
      ...nodes.filter((n) => n.type !== "boundary"),
    ],
    edges,
  };
}
