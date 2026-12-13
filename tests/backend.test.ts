import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import * as projectResources from "../app/api/projects/[projectId]/[...resource]/route";
import * as projects from "../app/api/projects/route";
import * as session from "../app/api/session/route";
import type { EditOperation } from "../lib/domain/operations";
import { getProjectService, ProjectService, ServiceError } from "../lib/server/service";
import { SQLiteStore } from "../lib/server/store";
import type { DraftSummary, McpActor, ProjectSummary, ReviewView } from "../lib/server/types";

const human = { kind: "human", id: "local-engineer" } as const;
const rawAvro = '{\r\n  "type":"record","name":"Details","fields":[\r\n' +
  '    {"name":"label","type":["null","string"],"default":null}\r\n  ]\r\n}\r\n';

function databasePath(t: TestContext, close: () => void): string {
  const directory = mkdtempSync(join(tmpdir(), "contract-visualiser-backend-"));
  t.after(() => {
    try {
      close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  return join(directory, "test.sqlite");
}

function setup(t: TestContext) {
  const stores: SQLiteStore[] = [];
  const path = databasePath(t, () => stores.forEach((store) => store.close()));
  const connect = () => {
    const store = new SQLiteStore(path);
    stores.push(store);
    return new ProjectService(store);
  };
  const service = connect();
  const project = service.createProject(human, { name: "Reference architecture" });
  return { service, project, connect };
}

function component(id: string, name = id): EditOperation {
  return { type: "component.create", component: { id, name } };
}

function patch(draft: DraftSummary, requestId: string, operations: EditOperation[]) {
  return { baseVersion: draft.baseVersion, expectedRevision: draft.revision, requestId, operations };
}

function decide(review: ReviewView, requestId: string) {
  return { baseVersion: review.baseVersion, revision: review.revision, digest: review.digest, requestId };
}

function code(expected: string) {
  return (error: unknown) => error instanceof ServiceError && error.code === expected;
}

test("drafts reload by exact revision and preserve Avro source and ownership", (t) => {
  const { service, project, connect } = setup(t);
  const { projectId } = project;
  const create = { baseVersion: 0, requestId: "draft-1" };
  const { draft } = service.createDraft(human, projectId, create);
  assert.deepEqual(service.createDraft(human, projectId, create).draft, draft);
  assert.deepEqual(service.getSnapshot(human, projectId).snapshot.components, []);
  const batch = patch(draft, "draft-1-edit", [
    component("owner", "Schema owner"),
    { type: "schema.create", schema: { id: "details", componentId: "owner", version: "1", raw: rawAvro } },
  ]);
  const added = service.applyOperations(human, projectId, draft.draftId, batch);
  assert.deepEqual(service.applyOperations(human, projectId, draft.draftId, batch), added);
  assert.throws(() => service.applyOperations(human, projectId, draft.draftId, {
    ...batch,
    operations: [component("different")],
  }), code("REQUEST_ID_REUSED"));

  const renamed = service.applyOperations(human, projectId, draft.draftId, patch(added.draft, "rename", [
    { type: "component.update", id: "owner", changes: { name: "Renamed owner" } },
  ]));
  const reloaded = connect();
  assert.deepEqual(reloaded.listDrafts(human, projectId), [renamed.draft]);
  assert.deepEqual(reloaded.getPreview(human, projectId, draft.draftId).preview, renamed.preview);
  const selected = reloaded.getComponent(human, projectId, "owner", { draftId: draft.draftId });
  assert.equal(selected.component.name, "Renamed owner");
  assert.equal(selected.schemas[0].raw, rawAvro);
  assert.deepEqual(selected.contracts, []);
  assert.deepEqual(selected.consumed, []);
  assert.equal(reloaded.getComponent(human, projectId, "owner", { draftId: draft.draftId, revision: 1 }).component.name,
    "Schema owner");
  assert.deepEqual(reloaded.getSnapshot(human, projectId).snapshot.components, []);
});

test("a bad batch saves neither partial edits nor an idempotency receipt", (t) => {
  const { service, project: { projectId } } = setup(t);
  const { draft } = service.createDraft(human, projectId, { baseVersion: 0, requestId: "new-draft" });
  const duplicate = patch(draft, "same-request", [component("owner"), component("owner")]);
  assert.throws(() => service.applyOperations(human, projectId, draft.draftId, duplicate));
  assert.equal(service.getPreview(human, projectId, draft.draftId).revision, 0);
  assert.deepEqual(service.getPreview(human, projectId, draft.draftId).preview.candidate.components, []);
  const corrected = service.applyOperations(human, projectId, draft.draftId,
    patch(draft, duplicate.requestId, [component("owner")]));
  assert.equal(corrected.revision, 1);
});

test("a structurally valid draft with invalid Avro remains editable and cannot be submitted", (t) => {
  const { service, project: { projectId } } = setup(t);
  const { draft } = service.createDraft(human, projectId, { baseVersion: 0, requestId: "new-draft" });
  const blocked = service.applyOperations(human, projectId, draft.draftId, patch(draft, "add-invalid-schema", [
    component("owner"),
    { type: "schema.create", schema: { id: "details", componentId: "owner", version: "1", raw: "not JSON" } },
  ]));
  assert.equal(blocked.revision, 1);
  assert.equal(blocked.preview.eligible, false);
  assert.ok(blocked.preview.diagnostics.some((diagnostic) => diagnostic.code === "AVRO_INVALID"));
  assert.throws(() => service.submitForReview(human, projectId, draft.draftId, { revision: 1, requestId: "submit" }),
    code("REVIEW_BLOCKED"));
  const fixed = service.applyOperations(human, projectId, draft.draftId, patch(blocked.draft, "fix-schema", [
    { type: "schema.update", id: "details", changes: { raw: rawAvro } },
  ]));
  assert.equal(fixed.preview.eligible, true);
  assert.equal(service.submitForReview(human, projectId, draft.draftId, { revision: 2, requestId: "submit" }).status,
    "pending");
});

test("rejection, supersession, rollback and approval affect only the exact frozen review", (t) => {
  const { service, project: { projectId }, connect } = setup(t);
  const { draft } = service.createDraft(human, projectId, { baseVersion: 0, requestId: "new-draft" });
  const first = service.submitForReview(human, projectId, draft.draftId, { revision: 0, requestId: "submit-first" });
  const rebuilt = service.rebuildDraft(human, projectId, draft.draftId, {
    baseVersion: 0, expectedRevision: 0, requestId: "rebuild-first",
  });
  assert.equal(rebuilt.revision, 0);
  assert.equal(rebuilt.review?.digest, first.digest);
  const rejected = service.rejectReview(human, projectId, first.reviewId, decide(first, "reject-first"));
  assert.equal(rejected.status, "rejected");
  assert.equal(service.getSnapshot(human, projectId).snapshot.version, 0);

  const second = service.submitForReview(human, projectId, draft.draftId, { revision: 0, requestId: "submit-second" });
  const edited = service.applyOperations(human, projectId, draft.draftId, patch(draft, "add-owner", [
    component("owner"),
    { type: "schema.create", schema: { id: "details", componentId: "owner", version: "1", raw: rawAvro } },
  ]));
  assert.equal(service.getReview(human, projectId, second.reviewId).status, "superseded");
  assert.throws(() => service.approveReview(human, projectId, second.reviewId, decide(second, "old-approval")),
    code("REVIEW_CLOSED"));

  const review = service.submitForReview(human, projectId, draft.draftId, { revision: 1, requestId: "submit-third" });
  assert.deepEqual(review.preview.candidate, edited.preview.candidate);
  assert.notEqual(review.digest, second.digest);
  const approval = decide(review, "publish");
  assert.throws(() => service.approveReview(human, projectId, review.reviewId, { ...approval, digest: "0".repeat(64) }),
    code("REVIEW_MISMATCH"));
  service.store.run(`CREATE TRIGGER force_publish_failure BEFORE UPDATE OF current_version ON projects
    BEGIN SELECT RAISE(ABORT, 'simulated failure after inserting a version'); END`);
  assert.throws(() => service.approveReview(human, projectId, review.reviewId, approval), /simulated failure/);
  const reader = connect();
  assert.throws(() => reader.getSnapshot(human, projectId, { version: 1 }), code("NOT_FOUND"));
  assert.equal(reader.getSnapshot(human, projectId).snapshot.version, 0);
  assert.equal(reader.getReview(human, projectId, review.reviewId).status, "pending");
  assert.equal(reader.getPreview(human, projectId, draft.draftId).draft.status, "open");

  service.store.run("DROP TRIGGER force_publish_failure");
  const published = service.approveReview(human, projectId, review.reviewId, approval);
  assert.equal(published.publishedVersion, 1);
  assert.deepEqual(reader.getSnapshot(human, projectId).snapshot, review.preview.candidate);
  assert.deepEqual(reader.approveReview(human, projectId, review.reviewId, approval), published);
  assert.throws(() => reader.approveReview(human, projectId, review.reviewId, decide(review, "publish-again")),
    code("REVIEW_CLOSED"));
  assert.throws(() => reader.getSnapshot(human, projectId, { version: 2 }), code("NOT_FOUND"));
});

test("two transport actors contend on one revision and retain normalised service parity", async (t) => {
  const { service, project: { projectId }, connect } = setup(t);
  const other = connect();
  const mcp: McpActor = { kind: "mcp", id: "test-client", projectId, scopes: ["read", "draft"] };
  const { draft } = service.createDraft(human, projectId, { baseVersion: 0, requestId: "new-draft" });
  const batch = patch(draft, "edit-request", [component("owner")]);
  const compete = await Promise.allSettled([
    Promise.resolve().then(() => service.applyOperations(human, projectId, draft.draftId, batch)),
    Promise.resolve().then(() => other.applyOperations(mcp, projectId, draft.draftId, batch)),
  ]);
  const successful = compete.filter((result) => result.status === "fulfilled");
  const failed = compete.filter((result) => result.status === "rejected");
  assert.equal(successful.length, 1);
  assert.equal(failed.length, 1);
  assert.ok(code("REVISION_CONFLICT")(failed[0].reason));
  assert.equal(other.getPreview(mcp, projectId, draft.draftId).revision, 1);

  const manualDraft = service.createDraft(human, projectId, { baseVersion: 0, requestId: "manual-copy" }).draft;
  const clientDraft = other.createDraft(mcp, projectId, { baseVersion: 0, requestId: "client-copy" }).draft;
  const manual = service.applyOperations(human, projectId, manualDraft.draftId, { ...batch, requestId: "repeat-edit" });
  const external = other.applyOperations(mcp, projectId, clientDraft.draftId, { ...batch, requestId: "repeat-edit" });
  assert.deepEqual(manual.preview, external.preview);
});

test("project scope, draft scope, revocation, and the human-only review decision are enforced", (t) => {
  const { service, project: { projectId } } = setup(t);
  const otherProject = service.createProject(human, { name: "Other project" });
  const reader: McpActor = { kind: "mcp", id: "reader", projectId, scopes: ["read"] };
  const writer: McpActor = { ...reader, id: "writer", scopes: ["read", "draft"] };
  const { draft } = service.createDraft(human, projectId, { baseVersion: 0, requestId: "new-draft" });
  const away = service.createDraft(human, otherProject.projectId, { baseVersion: 0, requestId: "away" }).draft;
  assert.equal(service.getSnapshot(reader, projectId).snapshot.version, 0);
  assert.throws(() => service.getSnapshot(reader, otherProject.projectId), code("FORBIDDEN"));
  assert.throws(() => service.getPreview(writer, projectId, away.draftId), code("NOT_FOUND"));
  assert.throws(() => service.getSnapshot({ kind: "human", id: "another-operator" }, projectId), code("FORBIDDEN"));
  assert.throws(() => service.applyOperations(reader, projectId, draft.draftId, patch(draft, "denied-edit", [component("a")])),
    code("FORBIDDEN"));
  let permissionChecks = 0;
  const revoked = { ...writer, isActive: () => ++permissionChecks < 3 };
  assert.throws(() => service.applyOperations(revoked, projectId, draft.draftId, patch(draft, "revoked-edit", [component("a")])),
    code("FORBIDDEN"));
  assert.equal(service.getPreview(human, projectId, draft.draftId).revision, 0);
  assert.equal(service.store.get<{ count: number }>(
    "SELECT count(*) AS count FROM audit_events WHERE actor_kind = 'mcp'",
  )?.count, 0);
  const review = service.submitForReview(writer, projectId, draft.draftId, { revision: 0, requestId: "submit" });
  assert.throws(() => service.approveReview(writer, projectId, review.reviewId, decide(review, "denied-approval")),
    code("FORBIDDEN"));
  assert.throws(() => service.rejectReview(writer, projectId, review.reviewId, decide(review, "denied-rejection")),
    code("FORBIDDEN"));
  assert.equal(service.getReview(human, projectId, review.reviewId).status, "pending");
  assert.equal(service.getSnapshot(human, projectId).snapshot.version, 0);
});

test("baseline drift blocks publication and preserves drafts for comparison", (t) => {
  const { service, project: { projectId } } = setup(t);
  const draftA = service.createDraft(human, projectId, { baseVersion: 0, requestId: "draft-a" }).draft;
  const draftB = service.createDraft(human, projectId, { baseVersion: 0, requestId: "draft-b" }).draft;
  const reviewA = service.submitForReview(human, projectId, draftA.draftId, { revision: 0, requestId: "review-a" });
  const reviewB = service.submitForReview(human, projectId, draftB.draftId, { revision: 0, requestId: "review-b" });
  service.approveReview(human, projectId, reviewA.reviewId, decide(reviewA, "approve-a"));
  assert.throws(() => service.approveReview(human, projectId, reviewB.reviewId, decide(reviewB, "approve-b")),
    code("BASELINE_CONFLICT"));
  assert.throws(() => service.applyOperations(human, projectId, draftB.draftId, patch(draftB, "edit-stale", [component("a")])),
    code("BASELINE_CONFLICT"));
  assert.equal(service.getPreview(human, projectId, draftB.draftId).currentVersion, 1);
  assert.equal(service.getPreview(human, projectId, draftB.draftId).draft.baseVersion, 0);
  assert.equal(service.rejectReview(human, projectId, reviewB.reviewId, decide(reviewB, "dismiss-b")).status, "rejected");
  assert.equal(service.getSnapshot(human, projectId).snapshot.version, 1);
});

test("browser routes enforce local session and origin and export the original attachment", async (t) => {
  const priorPath = process.env.CONTRACT_VISUALISER_DB_PATH;
  const path = databasePath(t, () => {
    getProjectService().store.close();
    if (priorPath === undefined) delete process.env.CONTRACT_VISUALISER_DB_PATH;
    else process.env.CONTRACT_VISUALISER_DB_PATH = priorPath;
  });
  process.env.CONTRACT_VISUALISER_DB_PATH = path;
  const host = "127.0.0.1:3141";
  const origin = `http://${host}`;
  const request = (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("Host", host);
    return new Request(new URL(url, origin), { ...init, headers });
  };
  assert.equal((await projects.GET(request("/api/projects"))).status, 401);
  assert.equal((await session.POST(request("/api/session", { method: "POST" }))).status, 403);
  assert.equal((await session.POST(request("/api/session", {
    method: "POST", headers: { Origin: "http://localhost:3141" },
  }))).status, 403);
  const start = await session.POST(request("/api/session", { method: "POST", headers: { Origin: origin } }));
  assert.equal(start.status, 204);
  const cookie = start.headers.get("set-cookie");
  assert.ok(cookie?.includes("HttpOnly"));
  assert.ok(cookie?.includes("SameSite=Strict"));
  assert.ok(cookie);
  const authenticated = { Cookie: cookie.split(";")[0], Origin: origin, "Content-Type": "application/json" };
  const auth = { ...authenticated, Authorization: "Bearer unusable-on-human-routes" };
  assert.equal((await projects.POST(request("/api/projects", { method: "POST", headers: auth, body: "{}" }))).status, 403);

  const created = await projects.POST(request("/api/projects", {
    method: "POST", headers: authenticated, body: JSON.stringify({ name: "Browser project" }),
  }));
  assert.equal(created.status, 201);
  const { projectId } = await created.json() as ProjectSummary;
  const service = getProjectService();
  const { draft } = service.createDraft(human, projectId, { baseVersion: 0, requestId: "new-draft" });
  const { revision } = service.applyOperations(human, projectId, draft.draftId, patch(draft, "schema", [
    component("owner"),
    { type: "schema.create", schema: { id: "details", componentId: "owner", version: "1", raw: rawAvro } },
  ]));
  const raw = await projectResources.GET(request(
    `/api/projects/${projectId}/schemas/details/raw?draftId=${draft.draftId}&revision=${revision}`,
    { headers: authenticated },
  ), { params: Promise.resolve({ projectId, resource: ["schemas", "details", "raw"] }) });
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get("content-disposition"), 'attachment; filename="details.avsc"');
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()), Buffer.from(rawAvro));
});
