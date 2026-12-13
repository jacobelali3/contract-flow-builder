import { handleMcpRequest } from "@/lib/server/mcp-http";
import { getProjectService } from "@/lib/server/service";

export const runtime = "nodejs";

export function POST(request: Request): Promise<Response> {
  return handleMcpRequest(request, getProjectService);
}

export const GET = POST;
export const DELETE = POST;
