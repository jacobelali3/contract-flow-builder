import { createHash } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { idSchema } from "../domain/model";
import { DomainError } from "../domain/operations";
import { trackMcpTool } from "./mcp-access";
import { ServiceError, type ProjectService } from "./service";
import {
  applyOperationsSchema,
  createDraftSchema,
  snapshotSelectorSchema,
  submitReviewSchema,
  versionSchema,
  type DraftPreview,
  type McpActor,
  type SnapshotView,
} from "./types";

const maxResultBytes = 128 * 1024;
const chunkLength = 8_000;
const cursor = z.string().regex(/^[a-f0-9]{64}\.[1-9]\d{0,14}$/).optional().describe(
  "Opaque cursor from the previous page. Repeat the other arguments and concatenate JSON chunks before parsing.",
);
const projectInput = z.strictObject({ projectId: idSchema });
const snapshotInput = projectInput.extend({
  selector: snapshotSelectorSchema.describe("Select an approved version or a draft revision. An empty selector opens the latest approved version."),
  cursor,
});

type Context = { service: ProjectService; actor: McpActor };
type Payload = Record<string, unknown>;

function result(value: Payload, isError = false): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value, isError };
}

function withinLimit(value: CallToolResult): boolean {
  return Buffer.byteLength(JSON.stringify(value)) <= maxResultBytes;
}

function paginate(value: Payload, cursor: string | undefined): CallToolResult {
  const whole = result(value);
  if (!cursor && withinLimit(whole)) return whole;
  const json = JSON.stringify(value);
  const fingerprint = createHash("sha256").update(json).digest("hex");
  const [previous, next] = cursor?.split(".") ?? [];
  const offset = next ? Number(next) : 0;
  if ((previous && previous !== fingerprint) || offset >= json.length || offset % chunkLength !== 0) {
    throw new ServiceError(409, "INVALID_CURSOR", "The result changed or the cursor is invalid. Read from the first page.");
  }
  const end = offset + chunkLength;
  return result({
    projectId: value.projectId ?? (value.draft as DraftPreview["draft"] | undefined)?.projectId,
    format: "json-chunk",
    chunk: json.slice(offset, end),
    nextCursor: end < json.length ? `${fingerprint}.${end}` : null,
  });
}

function mutationResult(value: DraftPreview): CallToolResult {
  const full = result(value);
  if (withinLimit(full)) return full;
  const { preview, ...revision } = value;
  return result({
    ...revision,
    preview: {
      eligible: preview.eligible,
      diagnosticCount: preview.diagnostics.length,
      impactCount: preview.impacts.length,
      contractChanges: preview.diff.contracts.length,
      readWith: "get_preview",
    },
  });
}

function tool<Input extends z.ZodObject>(
  scope: "read" | "draft",
  description: string,
  schema: Input,
  execute: (context: Context, input: z.output<Input>) => CallToolResult,
) {
  return {
    scope,
    definition: {
      description,
      inputSchema: { ...schema.toJSONSchema(), type: "object" as const },
      annotations: { readOnlyHint: scope === "read", destructiveHint: false },
    },
    call: (context: Context, input: unknown) => execute(context, schema.parse(input)),
  };
}

function architecture({ snapshot, components: definitions, ...revision }: SnapshotView) {
  const operationsById = new Map(snapshot.operations.map((operation) => [operation.id, operation]));
  const definitionsByComponent = new Map(definitions.map((entry) => [entry.componentId, entry]));
  return {
    ...revision,
    projectId: snapshot.projectId,
    components: snapshot.components.map(({ id, name }) => ({
      id,
      name,
      contractCount: definitionsByComponent.get(id)?.contractIds.length ?? 0,
      schemaCount: definitionsByComponent.get(id)?.schemaIds.length ?? 0,
    })),
    operations: snapshot.operations.map(({ id, componentId, name, flowId }) => ({ id, componentId, name, flowId })),
    connections: snapshot.flows.flatMap((flow) => flow.nodes.flatMap((node) => node.kind === "call" ? [{
      flowId: flow.id,
      nodeId: node.id,
      consumerOperationId: flow.operationId,
      consumerComponentId: operationsById.get(flow.operationId)?.componentId,
      providerOperationId: node.providerOperationId,
      providerComponentId: operationsById.get(node.providerOperationId)?.componentId,
    }] : [])),
  };
}

const tools = {
  get_architecture: tool("read", "Read component and operation IDs, owned definition counts and call connections.", snapshotInput,
    ({ service, actor }, { projectId, selector, cursor }) =>
      paginate(architecture(service.getSnapshot(actor, projectId, selector)), cursor)),
  get_component: tool("read", "Read a component's operations, owned contracts and Avro schemas, and consumed references.",
    snapshotInput.extend({ componentId: idSchema }), ({ service, actor }, { projectId, componentId, selector, cursor }) =>
      paginate({ projectId, ...service.getComponent(actor, projectId, componentId, selector) }, cursor)),
  get_definition: tool("read", "Read a contract or Avro schema, including the owner and raw definition.",
    snapshotInput.extend({ definitionId: idSchema, kind: z.enum(["contract", "schema"]) }),
    ({ service, actor }, { projectId, definitionId, kind, selector, cursor }) =>
      paginate({ projectId, ...service.getDefinition(actor, projectId, kind, definitionId, selector) }, cursor)),
  get_execution_flow: tool("read", "Read operation nodes, bindings and provider dependencies.",
    snapshotInput.extend({ operationId: idSchema }), ({ service, actor }, { projectId, operationId, selector, cursor }) =>
      paginate({ projectId, ...service.getExecutionFlow(actor, projectId, operationId, selector) }, cursor)),
  create_revision: tool("draft", "Open a draft from an approved version and return its initial revision.",
    projectInput.extend(createDraftSchema.shape), ({ service, actor }, { projectId, ...input }) => {
      const { draft, revision, currentVersion, rulesVersion } = service.createDraft(actor, projectId, input);
      return result({ draft, revision, currentVersion, rulesVersion });
    }),
  apply_operations: tool("draft", "Apply a revision-checked batch and return contract changes and findings. Read large previews with get_preview.",
    projectInput.extend({ draftId: idSchema, ...applyOperationsSchema.shape }),
    ({ service, actor }, { projectId, draftId, ...input }) => mutationResult(service.applyOperations(actor, projectId, draftId, input))),
  get_preview: tool("read", "Read the diff, impact, findings and review eligibility for a draft revision.",
    projectInput.extend({ draftId: idSchema, revision: versionSchema, cursor }),
    ({ service, actor }, { projectId, draftId, revision, cursor }) => paginate(service.getPreview(actor, projectId, draftId, revision), cursor)),
  submit_for_review: tool("draft", "Freeze a valid draft revision for the engineer to review in the browser.",
    projectInput.extend({ draftId: idSchema, ...submitReviewSchema.shape }),
    ({ service, actor }, { projectId, draftId, ...input }) => {
      const { preview, ...reference } = service.submitForReview(actor, projectId, draftId, input);
      return result({ ...reference, eligible: preview.eligible });
    }),
};

function toolError(error: unknown): CallToolResult {
  if (error instanceof ServiceError || error instanceof DomainError || error instanceof z.ZodError) {
    const problem = error instanceof ServiceError ? { code: error.code, message: error.message, details: error.details }
      : error instanceof DomainError ? { code: error.code, message: error.message, details: { path: error.path } }
      : { code: "INVALID_REQUEST", message: "Check the tool arguments.", details: error.issues.map(({ path, message }) => ({ path, message })) };
    const response = result({ error: problem }, true);
    return withinLimit(response) ? response : result({ error: { code: problem.code, message: "Inspect the revision with get_preview." } }, true);
  }
  console.error("Contract Visualiser MCP tool failed");
  return result({ error: { code: "INTERNAL_ERROR", message: "The server could not complete the tool call." } }, true);
}

export function createMcpServer(service: ProjectService, actor: McpActor): Server {
  const server = new Server({ name: "contract-visualiser", version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: Object.entries(tools).filter(([, tool]) => actor.scopes.includes(tool.scope)).map(([name, { definition }]) => ({
      ...definition,
      name,
      description: `${definition.description} Use project ID ${actor.projectId}.`,
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    if (!Object.hasOwn(tools, params.name)) {
      return toolError(new ServiceError(404, "TOOL_NOT_FOUND", "The requested tool is unavailable."));
    }
    const tool = tools[params.name as keyof typeof tools];
    let response: CallToolResult;
    try {
      if (!actor.scopes.includes(tool.scope) || !actor.isActive?.()) {
        throw new ServiceError(403, "FORBIDDEN", "This action is outside the current permissions.");
      }
      response = tool.call({ service, actor }, params.arguments);
    } catch (error) {
      response = toolError(error);
    }
    trackMcpTool(service, actor, params.name, response.isError ? "error" : "success");
    return response;
  });
  return server;
}
