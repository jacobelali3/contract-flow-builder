import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateMcp } from "./mcp-access";
import { createMcpServer } from "./mcp-tools";
import { ServiceError, type ProjectService } from "./service";

function httpError(status: number, code: string, message: string, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Cache-Control", "no-store");
  return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message, data: { code } } }, { status, headers });
}

export async function handleMcpRequest(request: Request, service: () => ProjectService): Promise<Response> {
  try {
    const actor = authenticateMcp(request, service);
    if (request.method !== "POST") {
      return httpError(405, "METHOD_NOT_ALLOWED", "Use POST for stateless MCP requests.", { Allow: "POST" });
    }
    const server = createMcpServer(service(), actor);
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      response.headers.set("Cache-Control", "no-store");
      return response;
    } finally {
      await server.close();
    }
  } catch (error) {
    if (error instanceof ServiceError) {
      return httpError(error.status, error.code, error.message,
        error.status === 401 ? { "WWW-Authenticate": "Bearer" } : undefined);
    }
    console.error("Contract Visualiser MCP request failed");
    return httpError(500, "INTERNAL_ERROR", "The server could not complete this request.");
  }
}
