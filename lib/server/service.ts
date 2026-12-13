import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import {
  canonicalStringify,
  emptySnapshot,
  getComponentDetail,
  type Preview,
  type ProjectSnapshot,
} from "../domain/model";
import { GENERATION_RULES_VERSION, rebuild } from "../domain/derive";
import { applyOperations, type EditOperation } from "../domain/operations";
import { SQLiteStore } from "./store";
import {
  applyOperationsSchema,
  createDraftSchema,
  createProjectSchema,
  decideReviewSchema,
  rebuildDraftSchema,
  snapshotSelectorSchema,
  submitReviewSchema,
  versionSchema,
  type Actor,
  type ComponentView,
  type DefinitionKind,
  type DefinitionView,
  type DraftPreview,
  type DraftSummary,
  type ProjectSummary,
  type ReviewReference,
  type ReviewView,
  type RevisionInfo,
  type SnapshotSelector,
  type SnapshotView,
} from "./types";

export class ServiceError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

const projectColumns = "id AS projectId, name, current_version AS currentVersion, created_at AS createdAt";
const draftColumns = `project_id AS projectId, id AS draftId, base_version AS baseVersion, revision,
  status, created_at AS createdAt, updated_at AS updatedAt`;
const reviewColumns = `project_id AS projectId, id AS reviewId, draft_id AS draftId,
  base_version AS baseVersion, revision, status, digest, rules_version AS rulesVersion,
  created_at AS createdAt, decided_at AS decidedAt, published_version AS publishedVersion`;

type ProjectRow = ProjectSummary & { ownerId: string };
type ReviewRow = ReviewReference & { storedPreview: string };
type DraftRevision = { source: string; storedPreview: string; rulesVersion: number };

function missing(entity: string): never {
  throw new ServiceError(404, "NOT_FOUND", `${entity} was not found.`);
}

function forbidden(): never {
  throw new ServiceError(403, "FORBIDDEN", "This action is outside the current permissions.");
}

function hash(value: unknown): string {
  return createHash("sha256").update(canonicalStringify(value)).digest("hex");
}

function parseStored<T>(value: string): T {
  return JSON.parse(value) as T;
}

function changedIds(operations: EditOperation[]): string[] {
  const ids = new Set<string>();
  for (const operation of operations) {
    for (const [key, value] of Object.entries(operation)) {
      if (typeof value === "string" && (key === "id" || key.endsWith("Id"))) ids.add(value);
      if (value && typeof value === "object" && "id" in value && typeof value.id === "string") {
        ids.add(value.id);
      }
    }
  }
  return [...ids].sort();
}

function reviewView({ storedPreview, ...reference }: ReviewRow): ReviewView {
  return { ...reference, preview: parseStored<Preview>(storedPreview) };
}

function reviewDigest(
  reference: Pick<ReviewReference, "projectId" | "draftId" | "baseVersion" | "revision" | "rulesVersion">,
  candidate: ProjectSnapshot,
): string {
  const { projectId, draftId, baseVersion, revision, rulesVersion } = reference;
  return hash({ projectId, draftId, baseVersion, revision, rulesVersion, candidate });
}

export class ProjectService {
  constructor(readonly store: SQLiteStore) {}

  listProjects(actor: Actor): ProjectSummary[] {
    if (actor.kind !== "human") forbidden();
    return this.store.all<ProjectSummary>(
      `SELECT ${projectColumns} FROM projects WHERE owner_id = ? ORDER BY created_at, id`,
      actor.id,
    );
  }

  createProject(actor: Actor, input: unknown): ProjectSummary {
    if (actor.kind !== "human") forbidden();
    const { name } = createProjectSchema.parse(input);
    const project = { projectId: randomUUID(), name, currentVersion: 0, createdAt: new Date().toISOString() };
    return this.store.transaction(() => {
      this.store.run(
        "INSERT INTO projects (id, owner_id, name, current_version, created_at) VALUES (?, ?, ?, 0, ?)",
        project.projectId, actor.id, name, project.createdAt,
      );
      this.store.run(
        "INSERT INTO versions (project_id, version, snapshot, rules_version, created_at) VALUES (?, 0, ?, ?, ?)",
        project.projectId, canonicalStringify(emptySnapshot(project.projectId)), GENERATION_RULES_VERSION, project.createdAt,
      );
      this.audit(actor, project.projectId, "create_project", [project.projectId], 0);
      return project;
    });
  }

  getSnapshot(actor: Actor, projectId: string, selector: SnapshotSelector = {}): SnapshotView {
    const { snapshot, ...revision } = this.loadSnapshot(actor, projectId, selector);
    const byComponent = new Map(snapshot.components.map(({ id }) =>
      [id, { componentId: id, contractIds: [] as string[], schemaIds: [] as string[] }]));
    for (const contract of snapshot.contracts) byComponent.get(contract.componentId)?.contractIds.push(contract.id);
    for (const schema of snapshot.schemas) byComponent.get(schema.componentId)?.schemaIds.push(schema.id);
    return { ...revision, snapshot, components: [...byComponent.values()] };
  }

  getComponent(actor: Actor, projectId: string, componentId: string, selector: SnapshotSelector = {}): ComponentView {
    const { snapshot, ...revision } = this.loadSnapshot(actor, projectId, selector);
    const detail = getComponentDetail(snapshot, componentId);
    if (!detail) missing("Component");
    return { ...revision, ...detail };
  }

  getDefinition(
    actor: Actor, projectId: string, kind: DefinitionKind, definitionId: string, selector: SnapshotSelector = {},
  ): DefinitionView {
    const { snapshot, ...revision } = this.loadSnapshot(actor, projectId, selector);
    if (kind === "contract") {
      const definition = snapshot.contracts.find((item) => item.id === definitionId);
      if (!definition) missing("Contract");
      return {
        ...revision, kind, componentId: definition.componentId, definition,
        schemas: snapshot.schemas.filter((item) => item.contractId === definition.id),
      };
    }
    const definition = snapshot.schemas.find((item) => item.id === definitionId);
    if (!definition) missing("Avro schema");
    return { ...revision, kind, componentId: definition.componentId, definition };
  }

  getExecutionFlow(actor: Actor, projectId: string, operationId: string, selector: SnapshotSelector = {}) {
    const { snapshot, ...revision } = this.loadSnapshot(actor, projectId, selector);
    const operation = snapshot.operations.find((item) => item.id === operationId);
    if (!operation) missing("Operation");
    const flow = snapshot.flows.find((item) => item.operationId === operationId);
    const providerIds = new Set(flow?.nodes.flatMap((node) => node.kind === "call" ? [node.providerOperationId] : []));
    return {
      ...revision,
      operation,
      flow,
      references: snapshot.references.filter((item) => item.consumerOperationId === operationId),
      providers: snapshot.operations.filter((item) => providerIds.has(item.id)),
    };
  }

  listDrafts(actor: Actor, projectId: string): DraftSummary[] {
    this.project(actor, projectId);
    return this.store.all<DraftSummary>(
      `SELECT ${draftColumns} FROM drafts WHERE project_id = ? ORDER BY updated_at DESC, id`,
      projectId,
    );
  }

  createDraft(actor: Actor, projectId: string, input: unknown): DraftPreview {
    this.project(actor, projectId, "draft");
    const { baseVersion, requestId } = createDraftSchema.parse(input);
    return this.mutation(actor, projectId, "create_draft", requestId, { baseVersion }, (project) => {
      const baseline = this.baseline(projectId, baseVersion);
      const date = new Date().toISOString();
      const draft: DraftSummary = {
        projectId, draftId: randomUUID(), baseVersion, revision: 0, status: "open", createdAt: date, updatedAt: date,
      };
      const source = { ...baseline, version: baseVersion + 1 };
      this.store.run(`INSERT INTO drafts
        (project_id, id, base_version, revision, status, created_at, updated_at) VALUES (?, ?, ?, 0, 'open', ?, ?)`,
        projectId, draft.draftId, baseVersion, date, date);
      const preview = rebuild(source, baseline);
      this.saveRevision(draft, source, preview);
      this.audit(actor, projectId, "create_draft", [draft.draftId], baseVersion, 0);
      return { draft, revision: 0, currentVersion: project.currentVersion, rulesVersion: GENERATION_RULES_VERSION, preview };
    });
  }

  applyOperations(actor: Actor, projectId: string, draftId: string, input: unknown): DraftPreview {
    this.project(actor, projectId, "draft");
    const { requestId, ...data } = applyOperationsSchema.parse(input);
    return this.advanceDraft(actor, projectId, draftId, "apply_operations", requestId, data);
  }

  rebuildDraft(actor: Actor, projectId: string, draftId: string, input: unknown): DraftPreview {
    this.project(actor, projectId, "draft");
    const { requestId, ...data } = rebuildDraftSchema.parse(input);
    return this.advanceDraft(actor, projectId, draftId, "rebuild_draft", requestId, { ...data, operations: [] });
  }

  getPreview(actor: Actor, projectId: string, draftId: string, revision?: number): DraftPreview {
    const project = this.project(actor, projectId);
    const draft = this.draft(projectId, draftId);
    const selectedRevision = revision === undefined ? draft.revision : versionSchema.parse(revision);
    const { storedPreview, rulesVersion } = this.draftRevision(draft, selectedRevision);
    const review = this.store.get<ReviewReference>(`SELECT ${reviewColumns} FROM reviews
      WHERE project_id = ? AND draft_id = ? AND revision = ?
      ORDER BY rowid DESC LIMIT 1`, projectId, draftId, selectedRevision);
    return {
      draft, revision: selectedRevision, currentVersion: project.currentVersion,
      rulesVersion, preview: parseStored<Preview>(storedPreview), ...(review ? { review } : {}),
    };
  }

  submitForReview(actor: Actor, projectId: string, draftId: string, input: unknown): ReviewView {
    this.project(actor, projectId, "draft");
    const { requestId, revision } = submitReviewSchema.parse(input);
    return this.mutation(actor, projectId, "submit_review", requestId, { draftId, revision }, (project) => {
      const draft = this.draft(projectId, draftId);
      this.assertCurrentDraft(project, draft, draft.baseVersion, revision);
      const revisionData = this.draftRevision(draft, revision);
      const existing = this.store.get<ReviewRow>(`SELECT ${reviewColumns}, preview AS storedPreview
        FROM reviews WHERE project_id = ? AND draft_id = ? AND status = 'pending'`, projectId, draftId);
      const preview = rebuild(parseStored<ProjectSnapshot>(revisionData.source), this.baseline(projectId, draft.baseVersion));
      if (!preview.eligible) {
        throw new ServiceError(422, "REVIEW_BLOCKED", "Resolve the blocking findings before submitting.", preview.diagnostics);
      }
      if (revisionData.rulesVersion !== GENERATION_RULES_VERSION ||
        canonicalStringify(preview) !== revisionData.storedPreview) {
        throw new ServiceError(409, "REBUILD_REQUIRED", "Rebuild the draft and inspect the new preview before submitting.");
      }
      if (existing) return reviewView(existing);
      const reference: ReviewReference = {
        projectId, reviewId: randomUUID(), draftId, baseVersion: draft.baseVersion, revision,
        status: "pending", rulesVersion: GENERATION_RULES_VERSION, digest: "",
        createdAt: new Date().toISOString(), decidedAt: null, publishedVersion: null,
      };
      reference.digest = reviewDigest(reference, preview.candidate);
      this.store.run(`INSERT INTO reviews (project_id, id, draft_id, base_version, revision, status, digest,
        preview, rules_version, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
        projectId, reference.reviewId, draftId, draft.baseVersion, revision, reference.digest,
        revisionData.storedPreview, reference.rulesVersion, reference.createdAt);
      this.audit(actor, projectId, "submit_review", [draftId, reference.reviewId], draft.baseVersion, revision);
      return { ...reference, preview };
    });
  }

  getReview(actor: Actor, projectId: string, reviewId: string): ReviewView {
    this.project(actor, projectId);
    return reviewView(this.review(projectId, reviewId));
  }

  approveReview(actor: Actor, projectId: string, reviewId: string, input: unknown): ReviewView {
    return this.decideReview(actor, projectId, reviewId, input, "approved");
  }

  rejectReview(actor: Actor, projectId: string, reviewId: string, input: unknown): ReviewView {
    return this.decideReview(actor, projectId, reviewId, input, "rejected");
  }

  private advanceDraft(
    actor: Actor, projectId: string, draftId: string, action: string, requestId: string,
    data: { baseVersion: number; expectedRevision: number; operations: EditOperation[] },
  ): DraftPreview {
    return this.mutation(actor, projectId, action, requestId, { draftId, ...data }, (project) => {
      const draft = this.draft(projectId, draftId);
      this.assertCurrentDraft(project, draft, data.baseVersion, data.expectedRevision);
      const recorded = this.draftRevision(draft, draft.revision);
      const baseline = this.baseline(projectId, draft.baseVersion);
      const source = parseStored<ProjectSnapshot>(recorded.source);
      const candidate = data.operations.length ? applyOperations(source, data.operations) : source;
      const preview = rebuild(candidate, baseline);
      if (!data.operations.length && recorded.rulesVersion === GENERATION_RULES_VERSION &&
        recorded.storedPreview === canonicalStringify(preview)) {
        this.audit(actor, projectId, action, [], draft.baseVersion, draft.revision);
        return this.getPreview(actor, projectId, draftId, draft.revision);
      }
      const next = { ...draft, revision: draft.revision + 1, updatedAt: new Date().toISOString() };
      const advanced = this.store.run(`UPDATE drafts SET revision = ?, updated_at = ?
        WHERE project_id = ? AND id = ? AND revision = ? AND status = 'open'`,
        next.revision, next.updatedAt, projectId, draftId, draft.revision);
      if (advanced !== 1) this.revisionConflict(project, draft);
      this.saveRevision(next, candidate, preview);
      this.store.run(`UPDATE reviews SET status = 'superseded', decided_at = ?
        WHERE project_id = ? AND draft_id = ? AND status = 'pending'`, next.updatedAt, projectId, draftId);
      this.audit(actor, projectId, action, changedIds(data.operations), draft.baseVersion, next.revision);
      return {
        draft: next, revision: next.revision, currentVersion: project.currentVersion,
        rulesVersion: GENERATION_RULES_VERSION, preview,
      };
    });
  }

  private decideReview(
    actor: Actor, projectId: string, reviewId: string, input: unknown, decision: "approved" | "rejected",
  ): ReviewView {
    if (actor.kind !== "human") forbidden();
    this.project(actor, projectId);
    const { requestId, ...expected } = decideReviewSchema.parse(input);
    const action = decision === "approved" ? "approve_review" : "reject_review";
    return this.mutation(actor, projectId, action, requestId, { reviewId, ...expected }, (project) => {
      const review = this.review(projectId, reviewId);
      if (review.status !== "pending") {
        throw new ServiceError(409, "REVIEW_CLOSED", "This review has already been closed.", { status: review.status });
      }
      if (review.baseVersion !== expected.baseVersion || review.revision !== expected.revision || review.digest !== expected.digest) {
        throw new ServiceError(409, "REVIEW_MISMATCH", "The requested decision does not match the frozen review.");
      }
      const draft = this.draft(projectId, review.draftId);
      const result = reviewView(review);
      const now = new Date().toISOString();
      let publishedVersion: number | null = null;
      if (decision === "approved") {
        this.assertCurrentDraft(project, draft, review.baseVersion, review.revision);
        const revision = this.draftRevision(draft, draft.revision);
        if (review.rulesVersion !== GENERATION_RULES_VERSION || review.rulesVersion !== revision.rulesVersion ||
          review.storedPreview !== revision.storedPreview || !result.preview.eligible ||
          review.digest !== reviewDigest(review, result.preview.candidate)) {
          throw new ServiceError(409, "REVIEW_MISMATCH", "The draft needs a new review before publication.");
        }
        publishedVersion = project.currentVersion + 1;
        const { candidate } = result.preview;
        if (candidate.projectId !== projectId || candidate.version !== publishedVersion) {
          throw new ServiceError(409, "REVIEW_MISMATCH", "The frozen candidate belongs to another version.");
        }
        this.store.run(`INSERT INTO versions (project_id, version, snapshot, rules_version, created_at)
          VALUES (?, ?, ?, ?, ?)`, projectId, publishedVersion, canonicalStringify(candidate), review.rulesVersion, now);
        const advanced = this.store.run(`UPDATE projects SET current_version = ? WHERE id = ? AND current_version = ?`,
          publishedVersion, projectId, review.baseVersion);
        if (advanced !== 1) this.revisionConflict(project, draft);
        this.store.run(`UPDATE drafts SET status = 'published', updated_at = ? WHERE project_id = ? AND id = ?`,
          now, projectId, draft.draftId);
      }
      this.store.run(`UPDATE reviews SET status = ?, decided_at = ?, published_version = ?
        WHERE project_id = ? AND id = ? AND status = 'pending'`, decision, now, publishedVersion, projectId, reviewId);
      this.audit(actor, projectId, action, [review.draftId, reviewId], review.baseVersion, review.revision);
      return { ...result, status: decision, decidedAt: now, publishedVersion };
    });
  }

  private loadSnapshot(
    actor: Actor, projectId: string, input: SnapshotSelector,
  ): RevisionInfo & { snapshot: ProjectSnapshot } {
    const project = this.project(actor, projectId);
    const selector = snapshotSelectorSchema.parse(input);
    if ("draftId" in selector) {
      const draft = this.draft(projectId, selector.draftId);
      const revision = selector.revision ?? draft.revision;
      const record = this.draftRevision(draft, revision);
      return {
        snapshot: parseStored<Preview>(record.storedPreview).candidate, draftId: draft.draftId,
        revision, baseVersion: draft.baseVersion, currentVersion: project.currentVersion,
      };
    }
    const version = selector.version ?? project.currentVersion;
    return { snapshot: this.baseline(projectId, version), baseVersion: version, currentVersion: project.currentVersion };
  }

  private project(actor: Actor, projectId: string, permission: "read" | "draft" = "read"): ProjectRow {
    this.assertAccess(actor, projectId, permission);
    const project = this.store.get<ProjectRow>(
      `SELECT ${projectColumns}, owner_id AS ownerId FROM projects WHERE id = ?`, projectId,
    );
    if (!project) missing("Project");
    if (actor.kind === "human" && project.ownerId !== actor.id) forbidden();
    return project;
  }

  private assertAccess(actor: Actor, projectId: string, permission: "read" | "draft"): void {
    if (actor.kind === "mcp" && (actor.projectId !== projectId || !actor.scopes.includes("read") ||
      !actor.scopes.includes(permission) || (actor.isActive && !actor.isActive()))) forbidden();
  }

  private baseline(projectId: string, version: number): ProjectSnapshot {
    const row = this.store.get<{ snapshot: string }>(
      "SELECT snapshot FROM versions WHERE project_id = ? AND version = ?", projectId, version,
    );
    if (!row) missing("Approved version");
    return parseStored<ProjectSnapshot>(row.snapshot);
  }

  private draft(projectId: string, draftId: string): DraftSummary {
    const row = this.store.get<DraftSummary>(
      `SELECT ${draftColumns} FROM drafts WHERE project_id = ? AND id = ?`, projectId, draftId,
    );
    if (!row) missing("Draft");
    return row;
  }

  private draftRevision(draft: DraftSummary, revision: number): DraftRevision {
    const row = this.store.get<DraftRevision>(
      `SELECT source, preview AS storedPreview, rules_version AS rulesVersion FROM draft_revisions
        WHERE project_id = ? AND draft_id = ? AND revision = ?`, draft.projectId, draft.draftId, revision,
    );
    if (!row) missing("Draft revision");
    return row;
  }

  private review(projectId: string, reviewId: string): ReviewRow {
    const row = this.store.get<ReviewRow>(
      `SELECT ${reviewColumns}, preview AS storedPreview FROM reviews WHERE project_id = ? AND id = ?`,
      projectId, reviewId,
    );
    if (!row) missing("Review");
    return row;
  }

  private saveRevision(draft: DraftSummary, source: ProjectSnapshot, preview: Preview): void {
    this.store.run(`INSERT INTO draft_revisions (project_id, draft_id, revision, source, preview, rules_version)
      VALUES (?, ?, ?, ?, ?, ?)`, draft.projectId, draft.draftId, draft.revision,
      canonicalStringify(source), canonicalStringify(preview), GENERATION_RULES_VERSION);
  }

  private assertCurrentDraft(project: ProjectRow, draft: DraftSummary, baseVersion: number, revision: number): void {
    if (draft.baseVersion !== baseVersion || draft.revision !== revision || draft.status !== "open") {
      this.revisionConflict(project, draft);
    }
    if (project.currentVersion !== draft.baseVersion) {
      throw new ServiceError(409, "BASELINE_CONFLICT", "The approved version has advanced. Fork a draft from the latest version.", {
        draftId: draft.draftId, baseVersion: draft.baseVersion, revision: draft.revision, currentVersion: project.currentVersion,
      });
    }
  }

  private revisionConflict(project: ProjectRow, draft: DraftSummary): never {
    throw new ServiceError(409, "REVISION_CONFLICT", "The draft revision has changed. Reload it before retrying.", {
      draftId: draft.draftId, baseVersion: draft.baseVersion, revision: draft.revision, currentVersion: project.currentVersion,
      status: draft.status,
    });
  }

  private mutation<T>(
    actor: Actor, projectId: string, action: string, requestId: string, input: unknown, perform: (project: ProjectRow) => T,
  ): T {
    return this.store.transaction(() => {
      const project = this.project(actor, projectId, "draft");
      const requestHash = hash({ action, input });
      const receipt = this.store.get<{ requestHash: string; result: string }>(`SELECT request_hash AS requestHash, result
        FROM mutation_receipts WHERE project_id = ? AND actor_kind = ? AND actor_id = ? AND request_id = ?`,
        projectId, actor.kind, actor.id, requestId);
      if (receipt) {
        if (receipt.requestHash !== requestHash) {
          throw new ServiceError(409, "REQUEST_ID_REUSED", "This request ID was already used for different content.");
        }
        return parseStored<T>(receipt.result);
      }
      const result = canonicalStringify(perform(project));
      this.store.run(`INSERT INTO mutation_receipts (project_id, actor_kind, actor_id, request_id, request_hash, result)
        VALUES (?, ?, ?, ?, ?, ?)`, projectId, actor.kind, actor.id, requestId, requestHash, result);
      this.assertAccess(actor, projectId, "draft");
      return parseStored<T>(result);
    });
  }

  private audit(
    actor: Actor, projectId: string, action: string, ids: string[], baseVersion: number, revision: number | null = null,
  ): void {
    this.store.run(`INSERT INTO audit_events
      (project_id, actor_kind, actor_id, action, changed_ids, base_version, revision, outcome, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'success', ?)`,
      projectId, actor.kind, actor.id, action, JSON.stringify(ids), baseVersion, revision, new Date().toISOString());
  }
}

const stores = globalThis as typeof globalThis & { contractVisualiserStores?: Map<string, SQLiteStore> };

export function getProjectService(): ProjectService {
  const configuredPath = process.env.CONTRACT_VISUALISER_DB_PATH;
  const path = configuredPath === ":memory:" ? configuredPath : resolve(/* turbopackIgnore: true */ configuredPath || ".contract-visualiser/visualiser.sqlite");
  const instances = stores.contractVisualiserStores ??= new Map();
  let store = instances.get(path);
  if (!store) {
    store = new SQLiteStore(path);
    instances.set(path, store);
  }
  // Route bundles share the database connection but each owns its error classes.
  return new ProjectService(store);
}
