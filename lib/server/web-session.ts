import { createHash, randomBytes } from "node:crypto";
import { getProjectService, ServiceError } from "./service";
import type { HumanActor } from "./types";

const localOperator: HumanActor = { kind: "human", id: "local-engineer" };
const cookieName = "contract_visualiser_session";
const sessionSeconds = 12 * 60 * 60;
const localAuthority = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function tokenFromCookie(request: Request): string | undefined {
  const pair = request.headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const token = pair?.slice(cookieName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : undefined;
}

function assertLocalWebRequest(request: Request, originRequired: boolean): void {
  if (request.headers.has("authorization")) {
    throw new ServiceError(403, "HUMAN_SESSION_REQUIRED", "Use a local browser session for this route.");
  }
  const host = request.headers.get("host");
  if (!host || !localAuthority.test(host)) {
    throw new ServiceError(403, "HOST_DENIED", "The browser API is available on loopback only.");
  }
  const origin = request.headers.get("origin");
  if (!origin && !originRequired) return;
  let expected: string;
  try {
    const protocol = origin?.startsWith("https://") ? "https:" : "http:";
    expected = new URL(`${protocol}//${host}`).origin;
  } catch {
    throw new ServiceError(403, "HOST_DENIED", "The browser API is available on loopback only.");
  }
  if (origin !== expected) {
    throw new ServiceError(403, "ORIGIN_DENIED", "Open the browser API from the same local address.");
  }
}

function hasSession(request: Request): boolean {
  const token = tokenFromCookie(request);
  if (!token) return false;
  return Boolean(getProjectService().store.get(
    "SELECT 1 FROM local_sessions WHERE token_digest = ? AND expires_at > ?", digest(token), Date.now(),
  ));
}

export function requireHumanSession(request: Request): HumanActor {
  assertLocalWebRequest(request, !["GET", "HEAD"].includes(request.method));
  if (!hasSession(request)) {
    throw new ServiceError(401, "HUMAN_SESSION_REQUIRED", "Open a local browser session first.");
  }
  return localOperator;
}

export function startHumanSession(request: Request): Response {
  assertLocalWebRequest(request, true);
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (!hasSession(request)) {
    const token = randomBytes(32).toString("hex");
    const now = Date.now();
    const store = getProjectService().store;
    store.transaction(() => {
      store.run("DELETE FROM local_sessions WHERE expires_at <= ?", now);
      store.run("INSERT INTO local_sessions (token_digest, expires_at) VALUES (?, ?)", digest(token), now + sessionSeconds * 1000);
    });
    const secure = request.headers.get("origin")?.startsWith("https://") ? "; Secure" : "";
    headers.set("Set-Cookie", `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionSeconds}${secure}`);
  }
  return new Response(null, { status: 204, headers });
}
