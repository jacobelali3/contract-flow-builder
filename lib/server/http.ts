import { ZodError } from "zod";
import { idSchema } from "../domain/model";
import { DomainError } from "../domain/operations";
import { ServiceError } from "./service";
import { snapshotSelectorSchema, versionSchema, type SnapshotSelector } from "./types";

const bodyLimit = 4 * 1024 * 1024;

export function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

export async function respond(action: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof ServiceError) {
      return json({ error: { code: error.code, message: error.message, details: error.details } }, error.status);
    }
    if (error instanceof DomainError) {
      return json({ error: { code: error.code, message: error.message, details: { path: error.path } } }, 422);
    }
    if (error instanceof ZodError) {
      const details = error.issues.map(({ message, path }) => ({ message, path }));
      return json({ error: { code: "INVALID_REQUEST", message: "Check the request fields.", details } }, 400);
    }
    console.error("Contract Visualiser browser request failed", error instanceof Error ? error.name : "UnknownError");
    return json({ error: { code: "INTERNAL_ERROR", message: "The server could not complete this request." } }, 500);
  }
}

export async function readJson(request: Request): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    throw new ServiceError(415, "UNSUPPORTED_MEDIA_TYPE", "Send a JSON request body.");
  }
  const tooLarge = new ServiceError(413, "BODY_TOO_LARGE", "The request exceeds the 4 MiB limit.");
  if (Number(request.headers.get("content-length")) > bodyLimit) throw tooLarge;
  const stream = request.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (stream) {
      const chunk = await stream.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > bodyLimit) {
        await stream.cancel().catch(() => undefined);
        throw tooLarge;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch (error) {
    if (error === tooLarge) throw error;
    throw new ServiceError(400, "INVALID_JSON", "The request body is not valid UTF-8 JSON.");
  } finally {
    stream?.releaseLock();
  }
}

function optionalVersion(params: URLSearchParams, key: string): number | undefined {
  const value = params.get(key);
  if (value === null) return undefined;
  if (!/^\d+$/.test(value)) throw new ServiceError(400, "INVALID_REQUEST", "Use an integer version or revision.");
  return versionSchema.parse(Number(value));
}

function query(request: Request, allowed: readonly string[]): URLSearchParams {
  const params = new URL(request.url).searchParams;
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) {
      throw new ServiceError(400, "INVALID_REQUEST", "The query contains an unknown or repeated parameter.");
    }
  }
  return params;
}

export function readSelector(request: Request): SnapshotSelector {
  const params = query(request, ["version", "draftId", "revision"]);
  const version = optionalVersion(params, "version");
  const revision = optionalVersion(params, "revision");
  const draftId = params.get("draftId");
  if (draftId !== null && version === undefined) return { draftId: idSchema.parse(draftId), revision };
  if (draftId === null && revision === undefined) return snapshotSelectorSchema.parse({ version });
  throw new ServiceError(400, "INVALID_REQUEST", "Select a version or a draft revision.");
}

export function readRevision(request: Request): number | undefined {
  return optionalVersion(query(request, ["revision"]), "revision");
}

export function rawDefinition(content: string | undefined, definitionId: string, extension: string): Response {
  if (content === undefined) throw new ServiceError(404, "NOT_FOUND", "This definition has no raw source.");
  const safeId = definitionId.replaceAll(":", "-");
  return new Response(content, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${safeId}.${extension}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
