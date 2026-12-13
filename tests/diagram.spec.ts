import { test, expect } from "@playwright/test";
import {
  sampleDiagram,
  parseDiagram,
  removeElements,
  absolutePosition,
  relationships,
  makeEdge,
} from "../lib/diagram";

test("export format round trips all entity and relationship types", () => {
  const graph = sampleDiagram();
  graph.edges = relationships.map((r, index) =>
    makeEdge("order", "api", r, `test-${index}`),
  );
  const parsed = parseDiagram(JSON.parse(JSON.stringify(graph)));
  expect(parsed.name).toBe(graph.name);
  expect(parsed.nodes).toHaveLength(12);
  expect(parsed.edges.map((e) => e.data?.relationship)).toEqual([
    ...relationships,
  ]);
});

test("removing a boundary preserves children and their absolute positions", () => {
  const graph = sampleDiagram();
  const api = graph.nodes.find((n) => n.id === "api")!;
  const position = absolutePosition(api, graph.nodes);
  const result = removeElements(graph, ["commerce"], []);
  expect(result.nodes.find((n) => n.id === "api")).toMatchObject({
    position,
    parentId: undefined,
    extent: undefined,
  });
  expect(result.edges).toHaveLength(graph.edges.length);
});

test("removing a node also removes its relationships", () => {
  const result = removeElements(sampleDiagram(), ["order"], []);
  expect(result.nodes.some((n) => n.id === "order")).toBe(false);
  expect(
    result.edges.some((e) => e.source === "order" || e.target === "order"),
  ).toBe(false);
});

test("import rejects broken graphs and unsafe node styles", () => {
  const graph = sampleDiagram();
  expect(() =>
    parseDiagram({ ...graph, nodes: [...graph.nodes, graph.nodes[0]] }),
  ).toThrow();
  expect(() =>
    parseDiagram({
      ...graph,
      edges: [{ ...graph.edges[0], target: "missing" }],
    }),
  ).toThrow();
  expect(() =>
    parseDiagram({
      ...graph,
      nodes: graph.nodes.map((n) =>
        n.id === "api" ? { ...n, parentId: "api" } : n,
      ),
    }),
  ).toThrow();
  expect(() =>
    parseDiagram({
      ...graph,
      edges: [{ ...graph.edges[0], data: { relationship: "UNKNOWN" } }],
    }),
  ).toThrow();
  const clean = parseDiagram({
    ...graph,
    nodes: graph.nodes.map((n) => ({
      ...n,
      style: {
        position: "fixed",
        width: 400,
        height: 400,
        backgroundImage: "url(https://example.com)",
      },
    })),
  });
  expect(clean.nodes[0].style).toEqual({ width: 400, height: 400 });
  expect(clean.nodes.find((n) => n.id === "api")?.style).toBeUndefined();
});

test("add and edit nodes, undo, redo, and persist changes", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/sketch");
  await expect(page.locator(".system-node")).toHaveCount(9);
  await page.getByRole("button", { name: "Database", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Element name", exact: true })
    .fill("Customer records");
  await page
    .getByRole("textbox", { name: "Technology", exact: true })
    .fill("PostgreSQL 17");
  await expect(
    page.locator(".system-node").filter({ hasText: "Customer records" }),
  ).toContainText("PostgreSQL 17");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Technology", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(
    page.locator(".system-node").filter({ hasText: "Customer records" }),
  ).toContainText("PostgreSQL 17");
  await expect(page.getByText("Saved locally")).toBeVisible();
  await page.reload();
  await expect(
    page.locator(".system-node").filter({ hasText: "Customer records" }),
  ).toContainText("PostgreSQL 17");
  expect(errors).toEqual([]);
});

test("create, edit, reverse, delete relationships and export", async ({
  page,
}) => {
  await page.goto("/sketch");
  await page
    .getByRole("button", { name: "Add relationship", exact: true })
    .click();
  await page.getByLabel("Relationship source").selectOption("db");
  await page.getByLabel("Relationship target").selectOption("listener");
  await page
    .locator(".connection-popover select")
    .nth(1)
    .selectOption("DEPENDS_ON");
  await page
    .getByRole("button", { name: "Create connection", exact: true })
    .click();
  await expect(page.getByLabel("Relationship type")).toHaveValue("DEPENDS_ON");
  await page.getByLabel("Relationship type").selectOption("REQUIRES");
  await page
    .getByRole("button", { name: "Reverse direction", exact: true })
    .click();
  await expect(page.locator(".endpoint").first()).toHaveText("Order listener");
  await expect(page.locator(".endpoint").last()).toHaveText("Orders database");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("order-platform.json");
  await page
    .getByRole("button", { name: "Delete connection", exact: true })
    .click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(8);
});

test("boundary membership moves together and deletion detaches members", async ({
  page,
}) => {
  await page.goto("/sketch");
  await page
    .locator(".system-node")
    .filter({ hasText: "Create order" })
    .click();
  await page.getByLabel("Element boundary").selectOption("fulfilment");
  await expect(page.getByLabel("Element boundary")).toHaveValue("fulfilment");
  await page.locator('[data-id="fulfilment"] .boundary-heading').click();
  await page
    .getByRole("button", { name: "Delete boundary", exact: true })
    .click();
  await expect(page.locator(".system-node")).toHaveCount(9);
  await page
    .locator(".system-node")
    .filter({ hasText: "Create order" })
    .click();
  await expect(page.getByLabel("Element boundary")).toHaveValue("");
});

test("import validates files and loads exported diagrams", async ({ page }) => {
  await page.goto("/sketch");
  await page.locator("input[type=file]").setInputFiles({
    name: "invalid.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":1}'),
  });
  await expect(page.getByRole("status")).toContainText("Invalid diagram");
  const graph = sampleDiagram();
  graph.name = "Imported architecture";
  await page.locator("input[type=file]").setInputFiles({
    name: "diagram.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(graph)),
  });
  await expect(page.getByLabel("Diagram name")).toHaveValue(
    "Imported architecture",
  );
});

test("node drag updates positions and canvas supports zoom and pan", async ({
  page,
}) => {
  await page.goto("/sketch");
  const node = page.locator('[data-id="order"]');
  const before = await node.getAttribute("style");
  await node.locator(".node-name").hover();
  await page.mouse.down();
  await page.mouse.move(700, 380, { steps: 12 });
  await page.mouse.up();
  await expect(node).not.toHaveAttribute("style", before!);
  const zoom = await page.locator(".zoom-value").innerText();
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(page.locator(".zoom-value")).not.toHaveText(zoom);
  await page.getByRole("button", { name: "Fit diagram", exact: true }).click();
});

test("mobile controls are accessible without horizontal page overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/sketch");
  await expect(
    page.getByRole("button", { name: "Toggle elements panel" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Toggle elements panel" }).click();
  await page.getByRole("button", { name: "Toggle properties panel" }).click();
  await expect(
    page.getByRole("button", { name: "Add relationship", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("drag handles creates a visible directed connection", async ({ page }) => {
  await page.goto("/sketch");
  await expect(page.getByText("Saved locally")).toBeVisible();
  const start = await page
    .locator('[data-id="db"] .react-flow__handle-right')
    .boundingBox();
  const end = await page
    .locator('[data-id="schema"] .react-flow__handle-left')
    .boundingBox();
  await page.mouse.move(
    start!.x + start!.width / 2,
    start!.y + start!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, {
    steps: 20,
  });
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(9);
  await expect(page.getByLabel("Relationship type")).toHaveValue("DEPENDS_ON");
});

test("boundary dragging moves its child and keyboard delete supports undo", async ({
  page,
}) => {
  await page.goto("/sketch");
  await expect(page.getByText("Saved locally")).toBeVisible();
  const boundary = page.locator('[data-id="commerce"]');
  const child = page.locator('[data-id="api"] .node-name');
  const before = await child.boundingBox();
  const heading = await boundary.locator(".boundary-heading").boundingBox();
  await page.mouse.move(heading!.x + 70, heading!.y + 20);
  await page.mouse.down();
  await page.mouse.move(heading!.x + 100, heading!.y + 50, { steps: 10 });
  await page.mouse.up();
  const after = await child.boundingBox();
  expect(after!.x).toBeGreaterThan(before!.x + 15);
  expect(after!.y).toBeGreaterThan(before!.y + 15);
  await page.getByRole("button", { name: "Database", exact: true }).click();
  await page.keyboard.press("Delete");
  await expect(page.locator(".system-node")).toHaveCount(9);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".system-node")).toHaveCount(10);
});
