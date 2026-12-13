import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import * as mcp from "../app/api/mcp/route";
import * as settings from "../app/api/mcp/status/route";
import * as web from "../app/api/projects/[projectId]/[...resource]/route";
import { POST as startSession } from "../app/api/session/route";
import type { EditOperation } from "../lib/domain/operations";
import { handleMcpRequest } from "../lib/server/mcp-http";
import { getProjectService, ProjectService } from "../lib/server/service";
import { SQLiteStore } from "../lib/server/store";
import type { DraftPreview, DraftSummary, ReviewReference } from "../lib/server/types";

const host = "127.0.0.1:3141";
const origin = `http://${host}`;
const human = { kind: "human", id: "local-engineer" } as const;
const toolNames = [
  "apply_operations", "create_revision", "get_architecture", "get_component", "get_definition", "get_execution_flow",
  "get_preview", "submit_for_review",
];

function request(url: string | URL, init?: RequestInit): Request {
  const headers = new Headers(init?.headers);
  if (!headers.has("Host")) headers.set("Host", host);
  return new Request(new URL(url, origin), { ...init, headers });
}

function fixture(t: TestContext, scope: "read" | "draft") {
  const directory = mkdtempSync(join(tmpdir(), "contract-visualiser-mcp-"));
  const path = join(directory, "test.sqlite");
  const token = randomBytes(32).toString("hex");
  const config = {
    CONTRACT_VISUALISER_DB_PATH: path,
    CONTRACT_VISUALISER_MCP_ENABLED: "true",
    CONTRACT_VISUALISER_MCP_HOST: host,
    CONTRACT_VISUALISER_MCP_TOKEN: token,
    CONTRACT_VISUALISER_MCP_SCOPE: scope,
    CONTRACT_VISUALISER_MCP_PROJECT_ID: "",
  };
  const prior = Object.keys(config).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, config);
  const service = getProjectService();
  t.after(() => {
    service.store.close();
    rmSync(directory, { recursive: true, force: true });
    for (const [key, value] of prior) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const { projectId } = service.createProject(human, { name: "Example architecture" });
  process.env.CONTRACT_VISUALISER_MCP_PROJECT_ID = projectId;
  const authorization = `Bearer ${token}`;
  const client = new Client({ name: "contract-visualiser-test", version: "1" });
  const connect = async () => {
    await client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", origin), {
      requestInit: { headers: { Authorization: authorization } },
      fetch: async (url, init) => {
        const input = request(url, init);
        return input.method === "POST" ? mcp.POST(input) : mcp.GET(input);
      },
    }));
    t.after(() => client.close());
    return client;
  };
  const browser = async () => {
    const session = await startSession(request("/api/session", { method: "POST", headers: { Origin: origin } }));
    assert.equal(session.status, 204);
    const cookie = session.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const headers = { Origin: origin, Cookie: cookie, "Content-Type": "application/json" };
    const post = (resource: string[], body: unknown, extraHeaders?: Record<string, string>) =>
      web.POST(request(`/api/projects/${projectId}/${resource.join("/")}`, {
        method: "POST", headers: { ...headers, ...extraHeaders }, body: JSON.stringify(body),
      }), { params: Promise.resolve({ projectId, resource }) });
    return { headers, post };
  };
  return { service, projectId, authorization, connect, browser, path };
}

async function call<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const response = await client.callTool({ name, arguments: args });
  assert.equal(response.isError, false, JSON.stringify(response.content));
  return response.structuredContent as T;
}

async function errorCode(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const response = await client.callTool({ name, arguments: args });
  assert.equal(response.isError, true, JSON.stringify(response.content));
  return (response.structuredContent as { error: { code: string } }).error.code;
}

const operations = [
  { type: "component.create", component: { id: "provider", name: "Provider" } },
  { type: "component.create", component: { id: "consumer", name: "Consumer" } },
  { type: "operation.create", operation: { id: "get-status", componentId: "provider", name: "Check status", inputs: [], outputs: [] } },
  { type: "operation.create", operation: { id: "monitor", componentId: "consumer", name: "Monitor", inputs: [], outputs: [], flowId: "monitor-flow" } },
  { type: "flow.create", flow: { id: "monitor-flow", operationId: "monitor", nodes: [
    { id: "request", kind: "input" }, { id: "provider-call", kind: "call", providerOperationId: "get-status" },
  ], edges: [{ id: "monitor-step", sourceNodeId: "request", targetNodeId: "provider-call" }], bindings: [] } },
  { type: "contract.create", contract: { id: "status-api", componentId: "provider", name: "Status API", version: "1",
    format: "openapi", ownership: "generated", operationIds: ["get-status"] } },
] satisfies EditOperation[];

test("SDK MCP draft results match the browser route and review approval remains human-only", async (t) => {
  const { service, projectId, authorization, connect, browser } = fixture(t, "draft");
  const client = await connect();
  assert.equal(client.getServerVersion()?.name, "contract-visualiser");
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name).sort(), toolNames);
  const { post } = await browser();
  const initial = { baseVersion: 0, requestId: "open-draft" };
  const browserDraft = await post(["drafts"], initial);
  assert.equal(browserDraft.status, 201);
  const { draft: manual } = await browserDraft.json() as DraftPreview;
  const { draft } = await call<{ draft: DraftSummary }>(client, "create_revision", { projectId, ...initial });
  const batch = { baseVersion: 0, expectedRevision: 0, requestId: "batch", operations };
  const browserEdit = await post(["drafts", manual.draftId, "operations"], batch);
  assert.equal(browserEdit.status, 200);
  const fromBrowser = await browserEdit.json() as DraftPreview;
  const fromMcp = await call<DraftPreview>(client, "apply_operations", { projectId, draftId: draft.draftId, ...batch });
  assert.equal(fromMcp.revision, 1);
  assert.deepEqual(fromMcp.preview, fromBrowser.preview);
  assert.ok(fromMcp.preview.candidate.contracts[0].definition);
  assert.equal(fromMcp.preview.eligible, true);
  assert.equal(await errorCode(client, "apply_operations", { projectId, draftId: draft.draftId, ...batch, requestId: "stale" }),
    "REVISION_CONFLICT");
  const { revision } = fromMcp;
  const selector = { draftId: draft.draftId, revision };
  const architecture = await call<{ connections: unknown[] }>(client, "get_architecture", { projectId, selector });
  assert.deepEqual(architecture.connections, [{
    flowId: "monitor-flow", nodeId: "provider-call", consumerOperationId: "monitor", consumerComponentId: "consumer",
    providerOperationId: "get-status", providerComponentId: "provider",
  }]);
  const component = await call<{ contracts: { id: string }[] }>(client, "get_component", { projectId, selector, componentId: "provider" });
  assert.equal(component.contracts[0].id, "status-api");
  const flow = await call<{ providers: { id: string }[] }>(client, "get_execution_flow", { projectId, selector, operationId: "monitor" });
  assert.equal(flow.providers[0].id, "get-status");
  const reread = await call<DraftPreview>(client, "get_preview", { projectId, ...selector });
  assert.deepEqual(reread.preview, fromBrowser.preview);
  const review = await call<ReviewReference>(client, "submit_for_review", { projectId, ...selector, requestId: "review" });
  assert.equal(review.status, "pending");
  assert.equal(await errorCode(client, "approve_review", { projectId, reviewId: review.reviewId }), "TOOL_NOT_FOUND");
  const approval = { baseVersion: 0, revision, digest: review.digest, requestId: "approve" };
  assert.equal((await post(["reviews", review.reviewId, "approve"], approval, { Authorization: authorization })).status, 403);
  assert.equal(service.getSnapshot(human, projectId).currentVersion, 0);
  assert.equal((await post(["reviews", review.reviewId, "approve"], approval)).status, 200);
  assert.deepEqual(service.getSnapshot(human, projectId).snapshot, fromBrowser.preview.candidate);
});

test("MCP rejects missing credentials and foreign origins, restricts scope and persists revocation", async (t) => {
  const { service, projectId, authorization, connect, browser, path } = fixture(t, "read");
  delete process.env.CONTRACT_VISUALISER_MCP_ENABLED;
  assert.equal((await mcp.POST(request("/api/mcp", { method: "POST" }))).status, 404);
  process.env.CONTRACT_VISUALISER_MCP_ENABLED = "true";
  const token = process.env.CONTRACT_VISUALISER_MCP_TOKEN;
  process.env.CONTRACT_VISUALISER_MCP_TOKEN = "0".repeat(64);
  assert.equal((await mcp.POST(request("/api/mcp", { method: "POST" }))).status, 503);
  process.env.CONTRACT_VISUALISER_MCP_TOKEN = token;
  assert.equal((await mcp.POST(request("/api/mcp", { method: "POST" }))).status, 401);
  assert.equal((await mcp.POST(request("/api/mcp", { method: "POST", headers: { Authorization: `Bearer ${"0".repeat(64)}` } }))).status, 401);
  assert.equal((await mcp.POST(request("/api/mcp", { method: "POST", headers: { Host: "example.test", Authorization: authorization } }))).status, 403);
  assert.equal((await mcp.POST(request("/api/mcp", { method: "POST", headers: { Origin: "http://example.test", Authorization: authorization } }))).status, 403);
  assert.equal((await settings.GET(request("/api/mcp/status"))).status, 401);
  const { headers, post } = await browser();
  const status = async () => settings.GET(request("/api/mcp/status", { headers }));
  assert.deepEqual(await (await status()).json(), { status: "enabled", endpoint: "/api/mcp", projectId, scope: "read" });
  const client = await connect();
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name).sort(), toolNames.filter((name) => name.startsWith("get_")));
  assert.equal(await errorCode(client, "create_revision", { projectId, requestId: "denied", baseVersion: 0 }), "FORBIDDEN");
  const other = service.createProject(human, { name: "Another project" });
  assert.equal(await errorCode(client, "get_architecture", { projectId: other.projectId, selector: {} }), "FORBIDDEN");
  assert.equal(await errorCode(client, "get_architecture", { projectId, selector: { revision: 0 } }), "INVALID_REQUEST");
  await call(client, "get_architecture", { projectId, selector: {} });
  const activity = await (await status()).json() as { clientActivity: { lastTool: string; outcome: string } };
  assert.equal(activity.clientActivity.lastTool, "get_architecture");
  assert.equal(activity.clientActivity.outcome, "success");
  const revoke = (override: Record<string, string> = {}) => settings.POST(request("/api/mcp/status", {
    method: "POST", headers: { ...headers, ...override },
  }));
  assert.equal((await revoke({ Origin: "http://example.test" })).status, 403);
  assert.equal((await revoke({ Authorization: authorization })).status, 403);
  assert.deepEqual(await (await revoke()).json(), { status: "disabled", endpoint: "/api/mcp" });
  await assert.rejects(client.listTools(), /404|disabled/i);
  const reopened = new ProjectService(new SQLiteStore(path));
  try {
    assert.equal((await handleMcpRequest(request("/api/mcp", { method: "POST", headers: { Authorization: authorization } }),
      () => reopened)).status, 404);
  } finally {
    reopened.store.close();
  }
  delete process.env.CONTRACT_VISUALISER_MCP_ENABLED;
  assert.equal((await post(["drafts"], { baseVersion: 0, requestId: "web-still-works" })).status, 201);
});

test("large definitions can be retrieved from bounded SDK calls without losing raw content", async (t) => {
  const { projectId, connect } = fixture(t, "draft");
  const client = await connect();
  const { draft } = await call<{ draft: DraftSummary }>(client, "create_revision", { projectId, baseVersion: 0, requestId: "open" });
  const raw = JSON.stringify({ type: "record", name: "Raw", doc: "例🌏".repeat(20_000), fields: [] });
  const applied = await call<DraftPreview>(client, "apply_operations", {
    projectId, draftId: draft.draftId, baseVersion: 0, expectedRevision: 0, requestId: "attach", operations: [
      { type: "component.create", component: { id: "owner", name: "Owner" } },
      { type: "schema.create", schema: { id: "raw", componentId: "owner", version: "1", raw } },
    ],
  });
  assert.equal(applied.revision, 1);
  assert.equal(applied.preview.eligible, true);
  const args = { projectId, definitionId: "raw", kind: "schema", selector: { draftId: draft.draftId, revision: applied.revision } };
  let cursor: string | null = null;
  let json = "";
  do {
    const response = await client.callTool({ name: "get_definition", arguments: { ...args, ...(cursor ? { cursor } : {}) } });
    assert.equal(response.isError, false);
    assert.ok(Buffer.byteLength(JSON.stringify(response)) < 128 * 1024);
    const page = response.structuredContent as { format: string; chunk: string; nextCursor: string | null };
    assert.equal(page.format, "json-chunk");
    json += page.chunk;
    cursor = page.nextCursor;
  } while (cursor);
  const complete = JSON.parse(json) as { componentId: string; definition: { raw: string } };
  assert.equal(complete.componentId, "owner");
  assert.equal(complete.definition.raw, raw);
  assert.equal(await errorCode(client, "get_definition", { ...args, cursor: `${"0".repeat(64)}.8000` }), "INVALID_CURSOR");
});

test("revocation rejects an authenticated write before its request finishes arriving", async (t) => {
  const { service, projectId, authorization, browser } = fixture(t, "draft");
  const { headers } = await browser();
  const source = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
  const body = new ReadableStream<Uint8Array>({ start: (controller) => source.resolve(controller) });
  const input = {
    method: "POST",
    headers: { Authorization: authorization, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body,
    duplex: "half",
  } satisfies RequestInit & { duplex: "half" };
  const pending = mcp.POST(request("/api/mcp", input));
  const controller = await source.promise;
  assert.equal((await settings.POST(request("/api/mcp/status", { method: "POST", headers }))).status, 200);
  controller.enqueue(new TextEncoder().encode(JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_revision", arguments: { projectId, baseVersion: 0, requestId: "pending" } },
  })));
  controller.close();
  const response = await pending;
  assert.equal(response.status, 200);
  const { result } = await response.json() as { result: { isError: boolean; structuredContent: { error: { code: string } } } };
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, "FORBIDDEN");
  assert.deepEqual(service.listDrafts(human, projectId), []);
});

test("MCP and web import identical YAML with atomic extraction, retries and revision checks", async (t) => {
  const { projectId, connect, browser, service } = fixture(t, "draft");
  const client = await connect();
  const tools = await client.listTools();
  assert.ok(JSON.stringify(tools.tools.find(({ name }) => name === "apply_operations")?.inputSchema).includes("contract.importOpenApi"));
  const { post } = await browser();
  const manual = await (await post(["drafts"], { baseVersion: 0, requestId: "manual-import" })).json() as DraftPreview;
  const { draft } = await call<{ draft: DraftSummary }>(client, "create_revision", { projectId, baseVersion: 0, requestId: "mcp-import" });
  const source = readFileSync("examples/flight-booking/rewards-service.yaml", "utf8");
  const batch = { baseVersion: 0, expectedRevision: 0, requestId: "import-source", operations: [
    { type: "component.create", component: { id: "rewards", name: "Rewards" } },
    { type: "contract.importOpenApi", id: "rewards-api", componentId: "rewards", ownership: "imported", definition: source },
  ] };
  const fromWeb = await (await post(["drafts", manual.draft.draftId, "operations"], batch)).json() as DraftPreview;
  const args = { projectId, draftId: draft.draftId, ...batch };
  const fromMcp = await call<DraftPreview>(client, "apply_operations", args);
  assert.deepEqual(fromMcp.preview, fromWeb.preview);
  assert.equal(fromMcp.preview.candidate.contracts[0].definition, source);
  assert.equal(fromMcp.preview.candidate.operations.length, 1);
  assert.deepEqual(await call<DraftPreview>(client, "apply_operations", args), fromMcp);
  assert.equal(await errorCode(client, "apply_operations", { ...args, requestId: "stale-import" }), "REVISION_CONFLICT");
  assert.equal(await errorCode(client, "apply_operations", { ...args, expectedRevision: 1, requestId: "invalid-import", operations: [
    { type: "component.create", component: { id: "partial", name: "Must roll back" } },
    { type: "contract.importOpenApi", id: "invalid", componentId: "partial", ownership: "imported", definition: "invalid: [" },
  ] }), "OPENAPI_IMPORT_INVALID");
  assert.equal(service.getPreview(human, projectId, draft.draftId).revision, 1);
  assert.equal(service.getPreview(human, projectId, draft.draftId).preview.candidate.components.length, 1);
  assert.equal(service.getSnapshot(human, projectId).snapshot.contracts.length, 0);
});
