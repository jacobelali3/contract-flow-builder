import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";
import type { EditOperation } from "../lib/domain/operations";
import type { ComponentView, DraftPreview, ProjectSummary, ReviewView, SnapshotView } from "../lib/server/types";

test.use({ actionTimeout: 8_000 });

const rawAvro = ' {"type":"record","name":"CatalogEntry","namespace":"examples",\r\n  "fields":[{"name":"description","type":["null","string"],"default":null}]}\r\n';
const originalContract = ' {"openapi":"3.0.3","info":{"title":"Catalog status","version":"1"},"paths":{}}\n';

const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const inspector = (page: Page) => page.getByRole("complementary", { name: "Component inspector" });
const explorer = (page: Page) => page.getByRole("complementary", { name: "Project explorer" });

async function createWorkspace(page: Page, name: string) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Opening workspace…" })).toHaveCount(0);
  await button(page, "New project").click();
  await page.getByRole("textbox", { name: "Project name", exact: true }).fill(name);
  await button(page, "Create project").click();
  await expect(explorer(page).getByText(name, { exact: true })).toBeVisible();
  await button(page, "Create draft").click();
  await expect(page.getByRole("status")).toHaveText("Draft created.");
}

async function createComponent(page: Page, name: string) {
  await explorer(page).getByLabel("Component name", { exact: true }).fill(name);
  await button(explorer(page), "Add component").click();
  await expect(inspector(page).getByRole("heading", { name, exact: true })).toBeVisible();
}

function formUnder(scope: Locator, summary: string) {
  return scope.getByText(summary, { exact: true }).locator("..");
}

async function createContract(panel: Locator, name: string, definition?: string) {
  const section = formUnder(panel, "Define contract");
  await section.getByText("Define contract", { exact: true }).click();
  await section.getByLabel("Contract name", { exact: true }).fill(name);
  if (definition !== undefined) {
    await section.getByRole("combobox", { name: "Ownership", exact: true }).selectOption("imported");
    await section.getByRole("textbox", { name: "Contract definition", exact: true }).fill(definition);
  }
  await button(section, "Add contract").click();
  await expect(panel.getByRole("region", { name: `Definition ${name}`, exact: true })).toBeVisible();
  await section.getByText("Define contract", { exact: true }).click();
}

async function createOperation(page: Page, contract: string, operation: { name: string; path: string; input: string; output: string }) {
  const panel = inspector(page);
  const summary = `Add operation to ${contract}`;
  const section = formUnder(panel, summary);
  await section.getByText(summary, { exact: true }).click();
  await section.getByLabel("Operation name", { exact: true }).fill(operation.name);
  await section.getByLabel("HTTP path", { exact: true }).fill(operation.path);
  await button(section, "Add operation").click();
  await button(panel, `Open ${operation.name} flow`).click();
  const fields = page.getByRole("form", { name: "Operation fields" });
  await button(fields, "Add request field").click();
  await fields.getByLabel("Request field 1 name", { exact: true }).fill(operation.input);
  await button(fields, "Add response field").click();
  await fields.getByLabel("Response field 1 name", { exact: true }).fill(operation.output);
  const write = page.waitForResponse((response) => response.url().endsWith("/operations") && response.request().method() === "POST");
  await button(fields, "Save operation").click();
  expect((await write).status()).toBe(200);
}

async function addBinding(page: Page, source: string, target: string) {
  const fields = page.getByRole("region", { name: "Field bindings", exact: true });
  const sourceField = fields.getByRole("combobox", { name: "Source field", exact: true });
  const targetField = fields.getByRole("combobox", { name: "Target field", exact: true });
  await sourceField.selectOption({ label: source });
  await targetField.selectOption({ label: target });
  await button(fields, "Add binding").click();
  await expect(fields.getByRole("paragraph").filter({ hasText: source }).filter({ hasText: target })).toBeVisible();
  await expect(sourceField).toHaveValue("");
  await expect(targetField).toHaveValue("");
}

test("manual inspector saves a disconnected owner's multiple definitions and recovers a malformed Avro file", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const project = `Inspector ${randomUUID().slice(0, 8)}`;
  await createWorkspace(page, project);
  await createComponent(page, "Catalog");
  await createComponent(page, "Separate component");
  const panel = inspector(page);
  const empty = panel.getByText("No contract or Avro schema attached", { exact: true });
  await expect(empty).toBeVisible();

  const canvas = page.getByRole("region", { name: "Architecture canvas" });
  const owner = canvas.getByLabel("Catalog", { exact: true });
  await owner.click();
  await expect(panel.getByRole("heading", { name: "Catalog", exact: true })).toBeVisible();
  const componentId = await owner.getAttribute("data-id");
  expect(componentId).toBeTruthy();
  await expect(canvas.locator(".react-flow__edge")).toHaveCount(0);

  const attach = formUnder(panel, "Attach an Avro schema");
  await attach.getByText("Attach an Avro schema", { exact: true }).click();
  await attach.getByLabel("Avro file", { exact: true }).setInputFiles({
    name: "CatalogEntry.avsc", mimeType: "application/json", buffer: Buffer.from("{"),
  });
  await expect(attach.getByRole("alert")).toContainText("Invalid JSON");
  await expect(attach.getByRole("textbox", { name: "Avro source", exact: true })).toHaveValue("{");
  await attach.getByLabel("Avro file", { exact: true }).setInputFiles({
    name: "CatalogEntry.avsc", mimeType: "application/json", buffer: Buffer.from(rawAvro),
  });
  await expect(attach.getByRole("alert")).toHaveCount(0);
  await button(attach, "Attach Avro schema").click();

  const original = panel.getByRole("region", { name: "Definition CatalogEntry", exact: true });
  await expect(panel.getByText("Contracts 0", { exact: true })).toBeVisible();
  await expect(panel.getByText("Avro schemas 1", { exact: true })).toBeVisible();
  await expect(original.getByRole("row", { name: /description/ })).toContainText('["null","string"]');
  await expect(original.getByRole("row", { name: /description/ }).getByRole("cell").last()).toHaveText("null");

  const exportFile = page.waitForEvent("download");
  await original.getByRole("link", { name: "Download original definition" }).click();
  const saved = await exportFile;
  expect(saved.suggestedFilename()).toMatch(/\.avsc$/);
  expect(await readFile(await saved.path())).toEqual(Buffer.from(rawAvro));

  await createContract(panel, "Catalog API");
  await createContract(panel, "Catalog status", originalContract);
  await expect(attach.getByRole("combobox", { name: "Linked contract", exact: true })).toBeVisible();
  await attach.getByRole("combobox", { name: "Linked contract", exact: true }).selectOption({ label: "Catalog API" });
  await attach.getByRole("combobox", { name: "Schema role", exact: true }).selectOption("response");
  await attach.getByLabel("Avro file", { exact: true }).setInputFiles({
    name: "CatalogResponse.avsc", mimeType: "application/json",
    buffer: Buffer.from(rawAvro.replace("CatalogEntry", "CatalogResponse")),
  });
  await button(attach, "Attach Avro schema").click();
  await expect(panel.getByRole("region", { name: "Definition CatalogResponse" })).toBeVisible();
  await expect(panel.getByText("Contracts 2", { exact: true })).toBeVisible();
  await expect(panel.getByText("Avro schemas 2", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: /CatalogEntry.*Standalone/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: /CatalogResponse.*Linked/ })).toBeVisible();

  await panel.getByLabel("Component name", { exact: true }).fill("Inventory");
  await button(panel, "Rename component").click();
  await expect(panel.getByRole("heading", { name: "Inventory", exact: true })).toBeVisible();
  const draftId = await page.getByRole("combobox", { name: "Revision", exact: true }).inputValue();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Revision", exact: true })).toHaveValue(draftId);
  await canvas.getByLabel("Inventory", { exact: true }).press("Enter");
  expect(await canvas.getByLabel("Inventory", { exact: true }).getAttribute("data-id")).toBe(componentId);
  await panel.getByRole("button", { name: /Catalog status.*imported/ }).click();
  const imported = panel.getByRole("region", { name: "Definition Catalog status", exact: true });
  await expect(imported.locator(".cv-owner code")).toHaveText(componentId!);
  expect(await imported.locator("pre").textContent()).toBe(originalContract);
  await panel.getByRole("button", { name: /CatalogEntry.*Standalone/ }).click();
  await expect(original.locator(".cv-owner code")).toHaveText(componentId!);
  await expect(original.getByText("examples.CatalogEntry", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("inspector.png") });

  await button(explorer(page), "Separate component").press("Enter");
  await expect(empty).toBeVisible();
  await expect(original).toHaveCount(0);
  await button(explorer(page), "Inventory").press("Enter");
  await button(explorer(page), "Separate component").press("Enter");
  await expect(panel.getByRole("heading", { name: "Separate component", exact: true })).toBeVisible();
  await expect(empty).toBeVisible();
  await page.getByRole("combobox", { name: "Revision", exact: true }).selectOption("baseline");
  await expect(explorer(page).getByRole("button", { name: "Inventory", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Rename component", exact: true })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Revision", exact: true }).selectOption(draftId);
  await button(explorer(page), "Inventory").click();
  await expect(panel.getByText("Avro schemas 2", { exact: true })).toBeVisible();

  await button(page, "Create draft").click();
  await expect(page.getByRole("status")).toHaveText("Draft created.");
  await createComponent(page, "Inventory");
  await expect(empty).toBeVisible();
  const revisions = page.getByRole("combobox", { name: "Revision", exact: true });
  const otherDraftId = await revisions.inputValue();
  expect(otherDraftId).not.toBe(draftId);
  await revisions.selectOption(draftId);
  await button(explorer(page), "Inventory").click();
  await expect(panel.getByText("Avro schemas 2", { exact: true })).toBeVisible();
  await revisions.selectOption(otherDraftId);
  await button(explorer(page), "Inventory").click();
  await expect(empty).toBeVisible();
  await expect(original).toHaveCount(0);
});

test("manual flow maps declared fields, rebuilds, rejects and publishes with MCP disabled", async ({ page, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const external: string[] = [];
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.route("**/*", async (route) => {
    const request = new URL(route.request().url());
    if (request.origin !== baseURL) {
      external.push(request.origin);
      await route.abort();
      return;
    }
    await route.continue();
  });

  const project = `Manual design ${randomUUID().slice(0, 8)}`;
  await createWorkspace(page, project);
  await button(page, "MCP settings").click();
  const settings = page.getByRole("region", { name: "MCP settings" });
  await expect(settings.getByText("disabled", { exact: true })).toBeVisible();
  await button(settings, "Close MCP settings").click();
  expect((await page.request.get("/api/mcp")).status()).toBe(404);

  await createComponent(page, "Catalog service");
  await createContract(inspector(page), "Catalog API");
  await createOperation(page, "Catalog API", {
    name: "Find catalog entry", path: "/entries", input: "itemKey", output: "catalogValue",
  });
  await button(page, "Architecture").click();
  await createComponent(page, "Lookup service");
  await createContract(inspector(page), "Lookup API");
  await createOperation(page, "Lookup API", {
    name: "Resolve entry", path: "/lookup", input: "lookupKey", output: "resolvedValue",
  });
  const flow = page.getByRole("region", { name: "Execution flow editor" });
  await button(flow, "Create execution flow").click();
  await flow.getByRole("combobox", { name: "Provider operation", exact: true }).selectOption({ label: "Catalog service · Find catalog entry" });
  await button(flow, "Add service call").click();
  await addBinding(page, "Input · lookupKey (string)", "Find catalog entry · itemKey (string)");
  await addBinding(page, "Find catalog entry · catalogValue (string)", "Output · resolvedValue (string)");

  const binding = flow.locator(".cv-binding").filter({
    has: page.getByRole("paragraph").filter({ hasText: "Output · resolvedValue" }),
  });
  await button(binding, "Remove binding").click();
  await expect(binding).toHaveCount(0);
  await button(page, "Review").click();
  await expect(button(page, "Submit for review")).toBeDisabled();
  await expect(page.getByText("Review blocked", { exact: true })).toBeVisible();
  const missing = page.getByRole("region", { name: "Diagnostics" }).getByRole("article").filter({ hasText: "SOURCE_MISSING" });
  await expect(missing).toContainText("resolvedValue");
  await missing.getByRole("button", { name: /^Field / }).first().click();
  await expect(flow.getByRole("heading", { name: "Resolve entry", exact: true })).toBeVisible();
  await addBinding(page, "Find catalog entry · catalogValue (string)", "Output · resolvedValue (string)");

  const projectId = await page.getByRole("combobox", { name: "Project", exact: true }).inputValue();
  const draftId = await page.getByRole("combobox", { name: "Revision", exact: true }).inputValue();
  const projectPath = `/api/projects/${projectId}`;
  const previewPath = `${projectPath}/drafts/${draftId}/preview`;
  async function rebuild() {
    const response = page.waitForResponse((result) => result.url().endsWith("/rebuild") && result.request().method() === "POST");
    await button(page, "Rebuild").click();
    const result = await response;
    expect(result.status()).toBe(200);
    return await result.json() as DraftPreview;
  }

  const rebuilt = await rebuild();
  expect((await rebuild()).preview).toEqual(rebuilt.preview);
  expect(rebuilt.preview).toMatchObject({ eligible: true, diagnostics: [] });
  const calledNode = flow.getByRole("region", { name: "Execution flow canvas" }).getByLabel("Find catalog entry", { exact: true });
  await calledNode.scrollIntoViewIfNeeded();
  const box = await calledNode.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 20, box!.y + box!.height / 2 + 30, { steps: 7 });
  await page.mouse.up();
  await expect.poll(async () => (await json<DraftPreview>(await page.request.get(previewPath))).revision).toBe(rebuilt.revision + 1);
  const moved = await json<DraftPreview>(await page.request.get(previewPath));
  expect(moved.preview.candidate.layout).not.toEqual(rebuilt.preview.candidate.layout);
  expect(moved.preview).toEqual({
    ...rebuilt.preview, candidate: { ...rebuilt.preview.candidate, layout: moved.preview.candidate.layout },
  });

  await button(page, "Architecture").click();
  await button(explorer(page), "Lookup service").click();
  await expect(inspector(page).getByRole("region", { name: "Consumed", exact: true }).getByText("Catalog service · Catalog API")).toBeVisible();
  await expect(inspector(page).getByRole("region", { name: "Owned", exact: true }).getByText("Catalog API", { exact: true })).toHaveCount(0);

  await button(page, "Changes").click();
  await expect(page.getByText("Eligible for review", { exact: true })).toBeVisible();
  const changes = page.getByRole("region", { name: "Model and contract differences" });
  const change = changes.locator("details").filter({ hasText: /added Lookup API/ });
  await change.locator("summary").click();
  await expect(change.locator("pre").first()).toHaveText("—");
  await expect(change.locator("pre").last()).toContainText("resolvedValue");
  await expect(change.getByRole("button").first()).toBeVisible();

  await button(page, "Review").click();
  await button(page, "Submit for review").click();
  await expect(button(page, "Approve and publish")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("before-approval.png") });
  await button(page, "Reject review").click();
  await expect(page.getByText("Review rejected. The draft is open for edits.", { exact: true })).toBeVisible();
  expect((await json<SnapshotView>(await page.request.get(`${projectPath}/snapshot`))).snapshot).toMatchObject({
    version: 0, components: [], operations: [], contracts: [],
  });

  await page.reload();
  await expect(page.getByRole("combobox", { name: "Revision", exact: true })).toHaveValue(draftId);
  await button(page, "Review").click();
  await button(page, "Submit for review").click();
  await button(page, "Approve and publish").click();
  await expect(page.getByText("Published approved version 1.", { exact: true })).toBeVisible();
  expect((await json<SnapshotView>(await page.request.get(`${projectPath}/snapshot`))).snapshot).toEqual(moved.preview.candidate);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Revision", exact: true })).toHaveValue("baseline");
  await button(explorer(page), "Lookup service").click();
  const approved = inspector(page).getByRole("region", { name: "Definition Lookup API", exact: true });
  await expect(approved.locator("pre")).toContainText("resolvedValue");
  await expect(inspector(page).getByText("Approved v1", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("after-approval.png") });
  expect(external).toEqual([]);
  expect(pageErrors).toEqual([]);
});

async function json<T>(response: APIResponse, status = 200): Promise<T> {
  const body = await response.text();
  expect(response.status(), `${response.url()}\n${body}`).toBe(status);
  return JSON.parse(body) as T;
}

test("HTTP inspector scopes owned definitions to the selected project and revision", async ({ request, baseURL }) => {
  const headers = { Origin: baseURL! };
  const unauthenticated = await request.get("/api/projects");
  expect(unauthenticated.status()).toBe(401);
  const wrongOrigin = await request.post("/api/session", { headers: { Origin: "http://localhost:3000" } });
  expect(wrongOrigin.status()).toBe(403);
  const session = await request.post("/api/session", { headers });
  expect(session.status()).toBe(204);
  expect(session.headers()["set-cookie"]).toContain("HttpOnly");

  const project = await json<ProjectSummary>(await request.post("/api/projects", {
    headers, data: { name: `Inspection history ${randomUUID()}` },
  }), 201);
  const path = `/api/projects/${project.projectId}`;
  const entry = await json<DraftPreview>(await request.post(`${path}/drafts`, {
    headers, data: { baseVersion: 0, requestId: randomUUID() },
  }), 201);
  const draft = `${path}/drafts/${entry.draft.draftId}`;
  const select = (revision: number) => `?draftId=${entry.draft.draftId}&revision=${revision}`;
  async function apply(expectedRevision: number, operations: EditOperation[]) {
    return json<DraftPreview>(await request.post(`${draft}/operations`, {
      headers, data: { baseVersion: 0, expectedRevision, requestId: randomUUID(), operations },
    }));
  }

  const original = await apply(0, [
    { type: "component.create", component: { id: "catalog", name: "Catalog" } },
    { type: "component.create", component: { id: "empty", name: "Empty" } },
    { type: "schema.create", schema: { id: "entry", componentId: "catalog", version: "1", raw: rawAvro } },
  ]);
  expect(original.preview.eligible).toBe(true);
  const renamed = await apply(original.revision, [
    { type: "component.update", id: "catalog", changes: { name: "Inventory" } },
    { type: "contract.create", contract: {
      id: "inventory-api", componentId: "catalog", name: "Inventory API", version: "1",
      format: "openapi", ownership: "generated", operationIds: [],
    } },
    { type: "schema.create", schema: {
      id: "response", componentId: "catalog", contractId: "inventory-api", version: "1",
      role: "response", raw: rawAvro.replace("CatalogEntry", "InventoryResponse"),
    } },
  ]);
  const [historical, current, empty] = await Promise.all([
    request.get(`${path}/components/catalog${select(original.revision)}`).then((response) => json<ComponentView>(response)),
    request.get(`${path}/components/catalog${select(renamed.revision)}`).then((response) => json<ComponentView>(response)),
    request.get(`${path}/components/empty${select(renamed.revision)}`).then((response) => json<ComponentView>(response)),
  ]);
  expect(historical.component).toEqual({ id: "catalog", name: "Catalog" });
  expect(historical.contracts).toEqual([]);
  expect(historical.schemas).toEqual([expect.objectContaining({ id: "entry", raw: rawAvro })]);
  expect(current.component).toEqual({ id: "catalog", name: "Inventory" });
  expect(current.contracts).toEqual([expect.objectContaining({ id: "inventory-api", componentId: "catalog" })]);
  expect(current.schemas).toEqual([
    expect.objectContaining({ id: "entry", componentId: "catalog", raw: rawAvro }),
    expect.objectContaining({ id: "response", componentId: "catalog", contractId: "inventory-api" }),
  ]);
  expect(current.consumed).toEqual([]);
  expect(empty).toMatchObject({ component: { id: "empty" }, contracts: [], schemas: [], consumed: [] });
  expect((await request.get(`${path}/components/catalog?version=0`)).status()).toBe(404);

  const download = await request.get(`${path}/schemas/entry/raw${select(renamed.revision)}`);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-disposition"]).toBe('attachment; filename="entry.avsc"');
  expect(await download.body()).toEqual(Buffer.from(rawAvro));

  const other = await json<ProjectSummary>(await request.post("/api/projects", {
    headers, data: { name: `Separate project ${randomUUID()}` },
  }), 201);
  expect((await request.get(`/api/projects/${other.projectId}/schemas/entry/raw${select(renamed.revision)}`)).status()).toBe(404);
  const baseline = await json<SnapshotView>(await request.get(`${path}/snapshot`));
  expect(baseline.snapshot).toMatchObject({ version: 0, components: [], contracts: [], schemas: [] });
});

test("HTTP approval publishes exactly one frozen revision and blocks a stale competing review", async ({ request, baseURL }) => {
  const headers = { Origin: baseURL! };
  expect((await request.post("/api/session", { headers })).status()).toBe(204);
  const project = await json<ProjectSummary>(await request.post("/api/projects", {
    headers, data: { name: `Review race ${randomUUID()}` },
  }), 201);
  const path = `/api/projects/${project.projectId}`;
  async function submit(baseVersion: number, name: string) {
    const { draft } = await json<DraftPreview>(await request.post(`${path}/drafts`, {
      headers, data: { baseVersion, requestId: randomUUID() },
    }), 201);
    const draftPath = `${path}/drafts/${draft.draftId}`;
    const { revision } = await json<DraftPreview>(await request.post(`${draftPath}/operations`, {
      headers, data: {
        baseVersion, expectedRevision: draft.revision, requestId: randomUUID(),
        operations: [{ type: "component.create", component: { id: name, name } }],
      },
    }));
    return json<ReviewView>(await request.post(`${draftPath}/submit`, {
      headers, data: { revision, requestId: randomUUID() },
    }), 201);
  }
  function approve({ reviewId, baseVersion, revision, digest }: ReviewView, requestId = randomUUID()) {
    return request.post(`${path}/reviews/${reviewId}/approve`, {
      headers, data: { baseVersion, revision, digest, requestId },
    });
  }

  const [first, stale] = await Promise.all([submit(0, "primary"), submit(0, "competing")]);
  const initial = await json<SnapshotView>(await request.get(`${path}/snapshot`));
  expect(initial.snapshot).toMatchObject({ version: 0, components: [] });
  const wrongDigest = await json<{ error: { code: string } }>(await approve({ ...first, digest: "0".repeat(64) }), 409);
  expect(wrongDigest.error.code).toBe("REVIEW_MISMATCH");

  const requestId = randomUUID();
  const published = await json<ReviewView>(await approve(first, requestId));
  expect(published).toMatchObject({ status: "approved", publishedVersion: 1 });
  expect(await json<ReviewView>(await approve(first, requestId))).toEqual(published);
  expect((await json<{ error: { code: string } }>(await approve(first), 409)).error.code).toBe("REVIEW_CLOSED");
  expect((await json<{ error: { code: string } }>(await approve(stale), 409)).error.code).toBe("BASELINE_CONFLICT");
  const baseline = await json<SnapshotView>(await request.get(`${path}/snapshot`));
  expect(baseline.snapshot).toEqual(first.preview.candidate);
  expect((await request.get(`${path}/snapshot?version=2`)).status()).toBe(404);

  const refreshed = await submit(1, "competing");
  const republished = await json<ReviewView>(await approve(refreshed));
  expect(republished.publishedVersion).toBe(2);
  const after = await json<SnapshotView>(await request.get(`${path}/snapshot`));
  expect(after.snapshot).toEqual(refreshed.preview.candidate);
});

test("imports three OpenAPI files, maps flight rewards, blocks a broken binding and publishes preserved YAML", async ({ page, request }) => {
  test.setTimeout(120_000);
  await createWorkspace(page, `Flight imports ${randomUUID().slice(0, 8)}`);
  expect((await request.get("/sketch")).status()).toBe(404);
  const fixtures = [
    ["Flight Booking API", "booking-api", "Flight Booking API Contract", "Book flight"],
    ["Booking Service", "booking-service", "Booking Service Contract", "Create reservation"],
    ["Rewards Service", "rewards-service", "Rewards Contract", "Apply reward points"],
  ];
  let rewardsSource = "";
  for (const [owner, filename, contract, operation] of fixtures) {
    await createComponent(page, owner);
    const form = formUnder(inspector(page), "Define contract");
    await form.getByText("Define contract", { exact: true }).click();
    const upload = form.getByLabel("OpenAPI file (.yaml, .yml or .json)");
    if (owner === "Flight Booking API") {
      await upload.setInputFiles({ name: "broken.yaml", mimeType: "application/yaml", buffer: Buffer.from("openapi: [broken") });
      await button(form, "Add contract").click();
      await expect(page.getByRole("alert").filter({ hasText: "Cannot import OpenAPI" })).toBeVisible();
      await expect(inspector(page).getByText("Contracts 0", { exact: true })).toBeVisible();
    }
    const source = (await readFile(`examples/flight-booking/${filename}.yaml`, "utf8")).replaceAll("\n", "\r\n");
    if (owner === "Rewards Service") rewardsSource = source;
    await upload.setInputFiles({ name: `${filename}.yaml`, mimeType: "application/yaml", buffer: Buffer.from(source) });
    await button(form, "Add contract").click();
    await expect(inspector(page).getByRole("region", { name: `Definition ${contract}`, exact: true })).toBeVisible();
    await expect(button(inspector(page), `Open ${operation} flow`)).toBeVisible();
    await expect(inspector(page).getByText("pointsToUse", { exact: false }).first()).toBeVisible();
  }
  const flow = page.getByRole("region", { name: "Execution flow editor" });
  await button(inspector(page), "Open Apply reward points flow").click();
  await button(flow, "Create execution flow").click();
  await addBinding(page, "Input · pointsToUse (integer)", "Output · pointsApplied (integer)");

  async function caller(owner: string, operation: string, provider: string, calledOperation: string, fields: string[]) {
    await button(page, "Architecture").click();
    await button(explorer(page), owner).click();
    await button(inspector(page), `Open ${operation} flow`).click();
    await button(flow, "Create execution flow").click();
    await flow.getByRole("combobox", { name: "Provider operation", exact: true }).selectOption({ label: `${provider} · ${calledOperation}` });
    await button(flow, "Add service call").click();
    for (const field of fields) {
      const type = field === "pointsToUse" ? "integer" : "string";
      await addBinding(page, `Input · ${field} (${type})`, `${calledOperation} · ${field} (${type})`);
    }
    await addBinding(page, `${calledOperation} · pointsApplied (integer)`, "Output · pointsApplied (integer)");
    await addBinding(page, owner === "Booking Service" ? "Input · flightId (string)" : `${calledOperation} · flightId (string)`, "Output · flightId (string)");
  }
  await caller("Booking Service", "Create reservation", "Rewards Service", "Apply reward points", ["memberId", "pointsToUse"]);
  await caller("Flight Booking API", "Book flight", "Booking Service", "Create reservation", ["flightId", "memberId", "pointsToUse"]);
  const resultBinding = flow.locator(".cv-binding").filter({ has: page.getByRole("paragraph").filter({ hasText: "Output · pointsApplied" }) });
  await button(resultBinding, "Remove binding").click();
  await button(page, "Review").click();
  await expect(button(page, "Submit for review")).toBeDisabled();
  await expect(page.getByRole("region", { name: "Diagnostics" })).toContainText("SOURCE_MISSING");
  await button(page, "Architecture").click();
  await button(explorer(page), "Flight Booking API").click();
  await button(inspector(page), "Open Book flight flow").click();
  await addBinding(page, "Create reservation · pointsApplied (integer)", "Output · pointsApplied (integer)");
  await button(page, "Review").click();
  await button(page, "Submit for review").click();
  await button(page, "Approve and publish").click();
  await expect(page.getByText("Published approved version 1.", { exact: true })).toBeVisible();
  await page.reload();
  await button(explorer(page), "Rewards Service").click();
  const definition = inspector(page).getByRole("region", { name: "Definition Rewards Contract", exact: true });
  const href = await definition.getByRole("link", { name: "Download original definition" }).getAttribute("href");
  const download = await page.request.get(href!);
  expect(download.headers()["content-disposition"]).toContain(".yaml");
  expect(await download.text()).toBe(rewardsSource);
});

test("the supplied four-service flight system imports and reports the missing booking ID producer", async ({ page }) => {
  test.setTimeout(120_000);
  await createWorkspace(page, `Supplied flight system ${randomUUID().slice(0, 8)}`);
  for (const [file, owner, operation] of [
    ["booking-service", "Booking Service", "createBooking"], ["flight-service", "Flight Service", "getFlightAvailability"],
    ["payment-service", "Payment Service", "processPayment"], ["frequent-flyer-service", "Frequent Flyer Service", "awardPoints"],
  ]) {
    await createComponent(page, owner);
    const form = formUnder(inspector(page), "Define contract");
    await form.getByText("Define contract", { exact: true }).click();
    await form.getByLabel("OpenAPI file (.yaml, .yml or .json)").setInputFiles(`examples/flight-booking-system/${file}.yaml`);
    await button(form, "Add contract").click();
    await expect(button(inspector(page), `Open ${operation} flow`)).toBeVisible();
  }
  await button(explorer(page), "Booking Service").click();
  await button(inspector(page), "Open createBooking flow").click();
  const flow = page.getByRole("region", { name: "Execution flow editor" });
  await button(flow, "Create execution flow").click();
  for (const provider of ["Flight Service · getFlightAvailability", "Payment Service · processPayment", "Frequent Flyer Service · awardPoints"]) {
    await flow.getByRole("combobox", { name: "Provider operation", exact: true }).selectOption({ label: provider });
    await button(flow, "Add service call").click();
  }
  for (const [source, target] of [
    ["Input · flightId (string)", "getFlightAvailability · flightId (string)"],
    ["getFlightAvailability · amountMinor (integer)", "processPayment · amountMinor (integer)"],
    ["getFlightAvailability · currency (string)", "processPayment · currency (string)"],
    ["Input · paymentMethodToken (string)", "processPayment · paymentMethodToken (string)"],
    ["Input · customerId (string)", "awardPoints · customerId (string)"],
    ["getFlightAvailability · distanceMiles (integer)", "awardPoints · distanceMiles (integer)"],
    ["Input · flightId (string)", "Output · flightId (string)"],
    ["processPayment · paymentId (string)", "Output · paymentId (string)"],
    ["awardPoints · pointsAwarded (integer)", "Output · pointsAwarded (integer)"],
  ]) await addBinding(page, source, target);
  await button(page, "Review").click();
  await expect(button(page, "Submit for review")).toBeDisabled();
  const diagnostics = page.getByRole("region", { name: "Diagnostics" });
  await expect(diagnostics).toContainText("bookingId");
  await expect(diagnostics).toContainText("SOURCE_MISSING");
  const projectId = await page.getByRole("combobox", { name: "Project", exact: true }).inputValue();
  const draftId = await page.getByRole("combobox", { name: "Revision", exact: true }).inputValue();
  const preview = await json<DraftPreview>(await page.request.get(`/api/projects/${projectId}/drafts/${draftId}/preview`));
  expect(preview.preview.candidate.contracts).toHaveLength(4);
  expect(preview.preview.candidate.flows[0].nodes.filter(({ kind }) => kind === "call")).toHaveLength(3);
  expect(preview.preview.eligible).toBe(false);
  const baseline = await json<SnapshotView>(await page.request.get(`/api/projects/${projectId}/snapshot`));
  expect(baseline.currentVersion).toBe(0);
});
