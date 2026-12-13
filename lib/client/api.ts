import type { EditOperation } from "../domain/operations";
import type {
  ComponentView, DraftPreview, DraftSummary, ProjectSummary, ReviewView,
  SnapshotSelector, SnapshotView,
} from "../server/types";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

export async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin", cache: "no-store", signal,
    ...(body === undefined ? {} : {
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new ApiError(response.status, data?.error?.code ?? "REQUEST_FAILED",
      data?.error?.message ?? `Request failed (${response.status}).`, data?.error?.details);
  }
  return data as T;
}

export function selectorQuery(selector: SnapshotSelector): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(selector)) {
    if (value !== undefined) query.set(key, String(value));
  }
  return query.size ? `?${query}` : "";
}

const projectPath = (id: string) => `/api/projects/${encodeURIComponent(id)}`;
const requestId = () => crypto.randomUUID();

export const api = {
  session: () => request<void>("/api/session", {}),
  projects: (signal?: AbortSignal) => request<{ projects: ProjectSummary[] }>("/api/projects", undefined, signal),
  createProject: (name: string) => request<ProjectSummary>("/api/projects", { name }),
  snapshot: (projectId: string, selector: SnapshotSelector = {}, signal?: AbortSignal) =>
    request<SnapshotView>(`${projectPath(projectId)}/snapshot${selectorQuery(selector)}`, undefined, signal),
  component: (projectId: string, id: string, selector: SnapshotSelector = {}, signal?: AbortSignal) =>
    request<ComponentView>(`${projectPath(projectId)}/components/${encodeURIComponent(id)}${selectorQuery(selector)}`, undefined, signal),
  drafts: (projectId: string, signal?: AbortSignal) =>
    request<{ drafts: DraftSummary[] }>(`${projectPath(projectId)}/drafts`, undefined, signal),
  createDraft: (projectId: string, baseVersion: number) =>
    request<DraftPreview>(`${projectPath(projectId)}/drafts`, { baseVersion, requestId: requestId() }),
  apply: (projectId: string, draft: DraftSummary, operations: EditOperation[], id = requestId()) =>
    request<DraftPreview>(`${projectPath(projectId)}/drafts/${encodeURIComponent(draft.draftId)}/operations`, {
      baseVersion: draft.baseVersion, expectedRevision: draft.revision, requestId: id, operations,
    }),
  preview: (projectId: string, draftId: string, revision?: number, signal?: AbortSignal) =>
    request<DraftPreview>(`${projectPath(projectId)}/drafts/${encodeURIComponent(draftId)}/preview${revision === undefined ? "" : `?revision=${revision}`}`, undefined, signal),
  rebuild: (projectId: string, draft: DraftSummary) =>
    request<DraftPreview>(`${projectPath(projectId)}/drafts/${encodeURIComponent(draft.draftId)}/rebuild`, {
      baseVersion: draft.baseVersion, expectedRevision: draft.revision, requestId: requestId(),
    }),
  submit: (projectId: string, draft: DraftSummary) =>
    request<ReviewView>(`${projectPath(projectId)}/drafts/${encodeURIComponent(draft.draftId)}/submit`, {
      revision: draft.revision, requestId: requestId(),
    }),
  review: (projectId: string, reviewId: string, signal?: AbortSignal) =>
    request<ReviewView>(`${projectPath(projectId)}/reviews/${encodeURIComponent(reviewId)}`, undefined, signal),
  decide: (review: ReviewView, action: "approve" | "reject") =>
    request<ReviewView>(`${projectPath(review.projectId)}/reviews/${encodeURIComponent(review.reviewId)}/${action}`, {
      baseVersion: review.baseVersion, revision: review.revision, digest: review.digest, requestId: requestId(),
    }),
  rawUrl: (projectId: string, kind: "contracts" | "schemas", id: string, selector: SnapshotSelector) =>
    `${projectPath(projectId)}/${kind}/${encodeURIComponent(id)}/raw${selectorQuery(selector)}`,
};
