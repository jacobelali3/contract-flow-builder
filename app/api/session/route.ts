import { respond } from "@/lib/server/http";
import { startHumanSession } from "@/lib/server/web-session";

export const runtime = "nodejs";

export function POST(request: Request): Promise<Response> {
  return respond(() => startHumanSession(request));
}
