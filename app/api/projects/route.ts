import { json, readJson, respond } from "@/lib/server/http";
import { getProjectService } from "@/lib/server/service";
import { requireHumanSession } from "@/lib/server/web-session";

export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return respond(() => {
    const actor = requireHumanSession(request);
    return json({ projects: getProjectService().listProjects(actor) });
  });
}

export function POST(request: Request): Promise<Response> {
  return respond(async () => {
    const actor = requireHumanSession(request);
    return json(getProjectService().createProject(actor, await readJson(request)), 201);
  });
}
