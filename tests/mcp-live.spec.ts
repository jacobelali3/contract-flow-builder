import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";
import type { Field } from "../lib/domain/model";
import type { EditOperation } from "../lib/domain/operations";
import type { DraftPreview, ReviewView, SnapshotView } from "../lib/server/types";

const rawAvro = ' {"type":"record","name":"CatalogEntry","namespace":"examples",\r\n  "fields":[{"name":"description","type":["null","string"],"default":null}]}\r\n';

const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const inspector = (page: Page) => page.getByRole("complementary", { name: "Component inspector" });
const explorer = (page: Page) => page.getByRole("complementary", { name: "Project explorer" });

async function createComponent(page: Page, name: string) {
  await explorer(page).getByLabel("Component name", { exact: true }).fill(name);
  await button(explorer(page), "Add component").click();
  await expect(inspector(page).getByRole("heading", { name, exact: true })).toBeVisible();
}

async function json<T>(response: APIResponse, status = 200): Promise<T> {
  const body = await response.text();
  expect(response.status(), `${response.url()}\n${body}`).toBe(status);
  return JSON.parse(body) as T;
}

test("live web and MCP revisions agree, contend, and allow manual continuation after disconnect @live-mcp", async ({ page, request, baseURL }) => {
  const projectId = process.env.ACCEPTANCE_MCP_PROJECT_ID;
  const token = process.env.ACCEPTANCE_MCP_TOKEN;
  test.skip(!projectId || !token, "Requires the dedicated loopback MCP acceptance instance");
  test.setTimeout(90_000);
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const headers = { Origin: baseURL! };
  const projectPath = `/api/projects/${projectId}`;
  const drafts = `${projectPath}/drafts`;
  expect((await request.post("/api/session", { headers })).status()).toBe(204);
  const client = new Client({ name: "contract-visualiser-acceptance", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  async function invoke<T>(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: { projectId, ...args } });
    expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
    return result.structuredContent as T;
  }

  async function webDraft(baseVersion: number) {
    return json<DraftPreview>(await request.post(drafts, { headers, data: { baseVersion, requestId: randomUUID() } }), 201);
  }

  async function webEdit({ draft, revision }: DraftPreview, operations: EditOperation[]) {
    return json<DraftPreview>(await request.post(`${drafts}/${draft.draftId}/operations`, {
      headers, data: { baseVersion: draft.baseVersion, expectedRevision: revision, requestId: randomUUID(), operations },
    }));
  }

  await client.connect(transport);
  try {
    const available = (await client.listTools()).tools.map(({ name }) => name);
    expect(available).toContain("apply_operations");
    expect(available).not.toContain("approve_review");

    const field = (id: string): Field => ({ id, name: "value", type: "string", nullable: false, required: true });
    let baseline = (await json<SnapshotView>(await request.get(`${projectPath}/snapshot`))).snapshot;
    if (baseline.version === 0) {
      const seeded = await webEdit(await webDraft(0), [
        { type: "component.create", component: { id: "provider", name: "Catalog service" } },
        { type: "component.create", component: { id: "consumer", name: "Lookup service" } },
        { type: "operation.create", operation: {
          id: "provide", componentId: "provider", name: "Read catalog", inputs: [], outputs: [field("provided")],
        } },
        { type: "operation.create", operation: {
          id: "consume", componentId: "consumer", name: "Lookup catalog", inputs: [], outputs: [field("resolved")],
        } },
        { type: "contract.create", contract: {
          id: "catalog-api", componentId: "provider", name: "Catalog API", format: "openapi", ownership: "generated",
          operationIds: ["provide"], version: "1",
        } },
        { type: "schema.create", schema: { id: "catalog-entry", componentId: "provider", version: "1", raw: rawAvro } },
        { type: "flow.create", flow: {
          id: "lookup-flow", operationId: "consume",
          nodes: [{ id: "request-catalog", kind: "call", providerOperationId: "provide" }, { id: "return-lookup", kind: "output" }],
          edges: [{ id: "catalog-to-output", sourceNodeId: "request-catalog", targetNodeId: "return-lookup" }],
          bindings: [{
            id: "catalog-result-mapping",
            source: { nodeId: "request-catalog", fieldId: "provided" }, target: { nodeId: "return-lookup", fieldId: "resolved" },
          }],
        } },
      ]);
      const review = await json<ReviewView>(await request.post(`${drafts}/${seeded.draft.draftId}/submit`, {
        headers, data: { revision: seeded.revision, requestId: randomUUID() },
      }), 201);
      const published = await json<ReviewView>(await request.post(`${projectPath}/reviews/${review.reviewId}/approve`, {
        headers, data: { baseVersion: 0, revision: review.revision, digest: review.digest, requestId: randomUUID() },
      }));
      expect(published.publishedVersion).toBe(1);
      baseline = published.preview.candidate;
    }
    expect(baseline.version).toBe(1);

    const operations: EditOperation[] = [{
      type: "operation.update", id: "provide", changes: { outputs: [{ ...field("provided"), type: "integer" }] },
    }];
    const [manualDraft, externalDraft] = await Promise.all([
      webDraft(1), invoke<Pick<DraftPreview, "draft">>("create_revision", { baseVersion: 1, requestId: randomUUID() }),
    ]);
    const [web, mcp] = await Promise.all([
      webEdit(manualDraft, operations),
      invoke<DraftPreview>("apply_operations", {
        draftId: externalDraft.draft.draftId, baseVersion: 1, expectedRevision: 0, requestId: randomUUID(), operations,
      }),
    ]);
    expect(mcp.preview).toEqual(web.preview);
    expect(mcp.preview.eligible).toBe(false);
    expect(mcp.preview.diagnostics.some(({ code }) => code === "TYPE_MISMATCH")).toBe(true);
    expect(mcp.preview.impacts.some(({ kind }) => kind === "incompatible")).toBe(true);
    const definition = await invoke<{ componentId: string; definition: { raw: string } }>("get_definition", {
      selector: { draftId: mcp.draft.draftId, revision: mcp.revision }, definitionId: "catalog-entry", kind: "schema",
    });
    expect(definition).toMatchObject({ componentId: "provider", definition: { raw: rawAvro } });

    await page.goto("/");
    const projectMenu = page.getByRole("combobox", { name: "Project", exact: true });
    await expect(projectMenu).toBeEnabled();
    await projectMenu.selectOption(projectId!);
    await page.getByRole("combobox", { name: "Revision", exact: true }).selectOption(web.draft.draftId);
    const staleWrite = `${drafts}/${web.draft.draftId}/operations`;
    const released = Promise.withResolvers<void>();
    const received = Promise.withResolvers<number>();
    await page.route(staleWrite, async (route) => {
      received.resolve(route.request().postDataJSON().expectedRevision);
      await released.promise;
      await route.continue();
    }, { times: 1 });

    await explorer(page).getByLabel("Component name", { exact: true }).fill("Local edit");
    const conflict = page.waitForResponse((response) => response.url().endsWith(staleWrite));
    await button(explorer(page), "Add component").click();
    try {
      expect(await received.promise).toBe(web.revision);
      const won = await invoke<DraftPreview>("apply_operations", {
        draftId: web.draft.draftId, baseVersion: 1, expectedRevision: web.revision, requestId: randomUUID(),
        operations: [{ type: "component.create", component: { id: "external-edit", name: "External edit" } }],
      });
      expect(won.revision).toBe(web.revision + 1);
    } finally {
      released.resolve();
    }
    const rejected = await conflict;
    expect(rejected.status()).toBe(409);
    expect(await rejected.json()).toMatchObject({ error: { code: "REVISION_CONFLICT" } });
    await expect(page.getByText("The draft has changed. Your edit is retained.")).toBeVisible();
    await expect(explorer(page).getByLabel("Component name", { exact: true })).toHaveValue("Local edit");
    await button(page, "Reload and reapply edit").click();
    await expect(button(explorer(page), "External edit")).toBeVisible();
    await expect(button(explorer(page), "Local edit")).toBeVisible();

    await button(page, "MCP settings").click();
    const settings = page.getByRole("region", { name: "MCP settings" });
    await expect(settings.getByText("enabled", { exact: true })).toBeVisible();
    await button(settings, "Disconnect client").click();
    await expect(settings.getByText("disabled", { exact: true })).toBeVisible();
    await expect(client.callTool({ name: "get_architecture", arguments: { projectId, selector: {} } })).rejects.toMatchObject({ code: 404 });
    await page.reload();
    await expect(button(explorer(page), "Local edit")).toBeVisible();
    await createComponent(page, "After disconnect");
    const afterDisconnect = await json<SnapshotView>(await request.get(`${projectPath}/snapshot`));
    expect(afterDisconnect.snapshot).toEqual(baseline);
  } finally {
    await client.close();
  }
});
