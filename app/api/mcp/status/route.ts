import { json, respond } from "@/lib/server/http";
import { mcpStatus, revokeMcp } from "@/lib/server/mcp-access";
import { getProjectService } from "@/lib/server/service";
import { requireHumanSession } from "@/lib/server/web-session";

export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return respond(() => json(mcpStatus(requireHumanSession(request), getProjectService)));
}

export function POST(request: Request): Promise<Response> {
  return respond(() => json(revokeMcp(requireHumanSession(request), getProjectService)));
}
