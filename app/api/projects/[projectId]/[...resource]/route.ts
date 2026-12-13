import { idSchema } from "@/lib/domain/model";
import { json, rawDefinition, readJson, readRevision, readSelector, respond } from "@/lib/server/http";
import { getProjectService, ServiceError } from "@/lib/server/service";
import { requireHumanSession } from "@/lib/server/web-session";

export const runtime = "nodejs";

type Context = { params: Promise<{ projectId: string; resource: string[] }> };

function unknownResource(): never {
  throw new ServiceError(404, "NOT_FOUND", "The requested project resource was not found.");
}

export function GET(request: Request, context: Context): Promise<Response> {
  return respond(async () => {
    const actor = requireHumanSession(request);
    const service = getProjectService();
    const params = await context.params;
    const projectId = idSchema.parse(params.projectId);
    const [resource, id, action, extra] = params.resource;

    if (resource === "snapshot" && id === undefined) {
      return json(service.getSnapshot(actor, projectId, readSelector(request)));
    }
    if (resource === "components" && id !== undefined && action === undefined) {
      return json(service.getComponent(actor, projectId, idSchema.parse(id), readSelector(request)));
    }
    if ((resource === "contracts" || resource === "schemas") && id !== undefined &&
      (action === undefined || action === "raw") && extra === undefined) {
      const kind = resource === "contracts" ? "contract" : "schema";
      const definitionId = idSchema.parse(id);
      const definition = service.getDefinition(actor, projectId, kind, definitionId, readSelector(request));
      if (action === undefined) return json(definition);
      return definition.kind === "schema"
        ? rawDefinition(definition.definition.raw, definitionId, "avsc")
        : rawDefinition(definition.definition.definition, definitionId, definition.definition.format === "openapi"
          ? (definition.definition.definition?.trimStart().startsWith("{") ? "json" : "yaml") : "avsc");
    }
    if (resource === "drafts" && id === undefined) {
      return json({ drafts: service.listDrafts(actor, projectId) });
    }
    if (resource === "drafts" && id !== undefined && action === "preview" && extra === undefined) {
      return json(service.getPreview(actor, projectId, idSchema.parse(id), readRevision(request)));
    }
    if (resource === "reviews" && id !== undefined && action === undefined) {
      return json(service.getReview(actor, projectId, idSchema.parse(id)));
    }
    return unknownResource();
  });
}

export function POST(request: Request, context: Context): Promise<Response> {
  return respond(async () => {
    const actor = requireHumanSession(request);
    const service = getProjectService();
    const params = await context.params;
    const projectId = idSchema.parse(params.projectId);
    const [resource, id, action, extra] = params.resource;

    if (resource === "drafts" && id === undefined) {
      return json(service.createDraft(actor, projectId, await readJson(request)), 201);
    }
    if (id === undefined || extra !== undefined) return unknownResource();
    const resourceId = idSchema.parse(id);
    if (resource === "drafts" && action === "operations") {
      return json(service.applyOperations(actor, projectId, resourceId, await readJson(request)));
    }
    if (resource === "drafts" && action === "rebuild") {
      return json(service.rebuildDraft(actor, projectId, resourceId, await readJson(request)));
    }
    if (resource === "drafts" && action === "submit") {
      return json(service.submitForReview(actor, projectId, resourceId, await readJson(request)), 201);
    }
    if (resource === "reviews" && action === "approve") {
      return json(service.approveReview(actor, projectId, resourceId, await readJson(request)));
    }
    if (resource === "reviews" && action === "reject") {
      return json(service.rejectReview(actor, projectId, resourceId, await readJson(request)));
    }
    return unknownResource();
  });
}
