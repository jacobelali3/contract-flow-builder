import { z } from "zod";
import {
  idSchema,
  nameSchema,
  type ComponentDetail,
  type Contract,
  type AvroSchema,
  type Preview,
  type ProjectSnapshot,
} from "../domain/model";
import { editOperationsSchema } from "../domain/operations";

export type HumanActor = { kind: "human"; id: string };
export type McpActor = {
  kind: "mcp";
  id: string;
  projectId: string;
  scopes: readonly ("read" | "draft")[];
  isActive?: () => boolean;
};
export type Actor = HumanActor | McpActor;

export const versionSchema = z.number().int().nonnegative();
export const snapshotSelectorSchema = z.union([
  z.strictObject({ version: versionSchema.optional() }),
  z.strictObject({ draftId: idSchema, revision: versionSchema.optional() }),
]);
export type SnapshotSelector = z.infer<typeof snapshotSelectorSchema>;

export const createProjectSchema = z.strictObject({ name: z.string().trim().pipe(nameSchema) });
export const createDraftSchema = z.strictObject({ baseVersion: versionSchema, requestId: idSchema });
export const rebuildDraftSchema = z.strictObject({
  baseVersion: versionSchema,
  expectedRevision: versionSchema,
  requestId: idSchema,
});
export const applyOperationsSchema = rebuildDraftSchema.extend({ operations: editOperationsSchema });
export const submitReviewSchema = z.strictObject({ revision: versionSchema, requestId: idSchema });
export const decideReviewSchema = z.strictObject({
  baseVersion: versionSchema,
  revision: versionSchema,
  digest: z.string().regex(/^[a-f0-9]{64}$/, "Expected a SHA-256 digest"),
  requestId: idSchema,
});

export type CreateDraftInput = z.infer<typeof createDraftSchema>;
export type ApplyOperationsInput = z.infer<typeof applyOperationsSchema>;
export type SubmitReviewInput = z.infer<typeof submitReviewSchema>;
export type DecideReviewInput = z.infer<typeof decideReviewSchema>;

export type ProjectSummary = {
  projectId: string;
  name: string;
  currentVersion: number;
  createdAt: string;
};

export type DraftSummary = {
  projectId: string;
  draftId: string;
  baseVersion: number;
  revision: number;
  status: "open" | "published";
  createdAt: string;
  updatedAt: string;
};

export type RevisionInfo = {
  baseVersion: number;
  currentVersion: number;
  draftId?: string;
  revision?: number;
};

export type SnapshotView = RevisionInfo & {
  snapshot: ProjectSnapshot;
  components: { componentId: string; contractIds: string[]; schemaIds: string[] }[];
};
export type ComponentView = RevisionInfo & ComponentDetail;
export type DefinitionKind = "contract" | "schema";
export type DefinitionView = RevisionInfo & (
  | { kind: "contract"; componentId: string; definition: Contract; schemas: AvroSchema[] }
  | { kind: "schema"; componentId: string; definition: AvroSchema }
);

export type ReviewReference = {
  projectId: string;
  reviewId: string;
  draftId: string;
  baseVersion: number;
  revision: number;
  status: "pending" | "superseded" | "rejected" | "approved";
  rulesVersion: number;
  digest: string;
  createdAt: string;
  decidedAt: string | null;
  publishedVersion: number | null;
};

export type ReviewView = ReviewReference & { preview: Preview };

export type DraftPreview = {
  draft: DraftSummary;
  revision: number;
  currentVersion: number;
  rulesVersion: number;
  preview: Preview;
  review?: ReviewReference;
};
