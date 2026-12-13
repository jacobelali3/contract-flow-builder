import { createHash, timingSafeEqual } from "node:crypto";
import { idSchema } from "../domain/model";
import { ServiceError, type ProjectService } from "./service";
import type { HumanActor, McpActor } from "./types";

const endpoint = "/api/mcp";
const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const tokenPattern = /^[0-9a-f]{64}$/i;

type Grant = { digest: string; projectId: string; scope: "read" | "draft"; host: string };
type ClientActivity = { lastTool: string; lastUsedAt: string; outcome: "success" | "error" };
type Availability = { status: "disabled" } | { status: "unavailable" } | { status: "enabled"; grant: Grant };

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function availability(service: () => ProjectService): Availability {
  if (process.env.CONTRACT_VISUALISER_MCP_ENABLED !== "true") return { status: "disabled" };
  const token = process.env.CONTRACT_VISUALISER_MCP_TOKEN;
  const project = idSchema.safeParse(process.env.CONTRACT_VISUALISER_MCP_PROJECT_ID);
  const scope = process.env.CONTRACT_VISUALISER_MCP_SCOPE ?? "read";
  const host = process.env.CONTRACT_VISUALISER_MCP_HOST ?? "127.0.0.1:3000";
  if (!token || !tokenPattern.test(token) || new Set(token.toLowerCase()).size < 12 || !project.success ||
    (scope !== "read" && scope !== "draft") || !localHost.test(host)) return { status: "unavailable" };
  try {
    if (new URL(`http://${host}`).host !== host.toLowerCase()) return { status: "unavailable" };
    const store = service().store;
    const credentialDigest = digest(token);
    if (store.get("SELECT 1 FROM mcp_revocations WHERE credential_digest = ?", credentialDigest)) {
      return { status: "disabled" };
    }
    if (!store.get("SELECT 1 FROM projects WHERE id = ?", project.data)) return { status: "unavailable" };
    return { status: "enabled", grant: { digest: credentialDigest, projectId: project.data, scope, host: host.toLowerCase() } };
  } catch {
    return { status: "unavailable" };
  }
}

export function authenticateMcp(request: Request, service: () => ProjectService): McpActor {
  const configured = availability(service);
  if (configured.status === "disabled") throw new ServiceError(404, "MCP_DISABLED", "MCP access is disabled.");
  if (configured.status === "unavailable") throw new ServiceError(503, "MCP_UNAVAILABLE", "MCP configuration is unavailable.");
  const { grant } = configured;
  if (request.headers.get("host")?.toLowerCase() !== grant.host) {
    throw new ServiceError(403, "HOST_DENIED", "Use the configured loopback host.");
  }
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== `http://${grant.host}`) {
    throw new ServiceError(403, "ORIGIN_DENIED", "Use the configured loopback origin.");
  }
  const token = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token || !timingSafeEqual(Buffer.from(digest(token)), Buffer.from(grant.digest))) {
    throw new ServiceError(401, "INVALID_CREDENTIAL", "Present the configured bearer credential.");
  }
  return {
    kind: "mcp",
    id: grant.digest,
    projectId: grant.projectId,
    scopes: grant.scope === "draft" ? ["read", "draft"] : ["read"],
    isActive: () => {
      if (request.signal.aborted) return false;
      const active = availability(service);
      return active.status === "enabled" && active.grant.digest === grant.digest &&
        active.grant.projectId === grant.projectId && active.grant.scope === grant.scope && active.grant.host === grant.host;
    },
  };
}

export function mcpStatus(actor: HumanActor, service: () => ProjectService) {
  const configured = availability(service);
  if (configured.status !== "enabled") return { status: configured.status, endpoint };
  const { grant } = configured;
  const projects = service();
  if (!projects.listProjects(actor).some(({ projectId }) => projectId === grant.projectId)) {
    return { status: "unavailable", endpoint };
  }
  const clientActivity = projects.store.get<ClientActivity>(`SELECT last_tool AS lastTool,
    last_used_at AS lastUsedAt, outcome FROM mcp_activity WHERE credential_digest = ?`, grant.digest);
  return { status: "enabled" as const, endpoint, projectId: grant.projectId, scope: grant.scope, clientActivity };
}

export function revokeMcp(actor: HumanActor, service: () => ProjectService) {
  const configured = availability(service);
  if (configured.status !== "enabled") return { status: configured.status, endpoint };
  const { grant } = configured;
  const projects = service();
  if (!projects.listProjects(actor).some(({ projectId }) => projectId === grant.projectId)) {
    throw new ServiceError(403, "FORBIDDEN", "This action is outside the current permissions.");
  }
  projects.store.run("INSERT OR IGNORE INTO mcp_revocations (credential_digest) VALUES (?)", grant.digest);
  return { status: "disabled" as const, endpoint };
}

export function trackMcpTool(service: ProjectService, actor: McpActor, tool: string, outcome: ClientActivity["outcome"]): void {
  try {
    service.store.run(`INSERT INTO mcp_activity (credential_digest, last_tool, last_used_at, outcome)
      VALUES (?, ?, ?, ?) ON CONFLICT (credential_digest) DO UPDATE SET
      last_tool = excluded.last_tool, last_used_at = excluded.last_used_at, outcome = excluded.outcome`,
    actor.id, tool, new Date().toISOString(), outcome);
  } catch {
    console.error("Contract Visualiser could not record MCP activity");
  }
}
