// The playground server's only entry: handle(Request) → Response. The Vercel function and the dev
// runner both call it. Routes so far: GET /api/health. Written by stream D.
import type { ApiError, ErrorCode, Health } from "../../packages/api/src/index.ts";

export type Deps = {
  /** The one origin whose POST requests are accepted. */
  allowedOrigin: string;
  /** Whether the model key is set. */
  modelConfigured: boolean;
  /** Whether the Monid key is set. */
  monidConfigured: boolean;
};

function errorResponse(status: number, code: ErrorCode, message: string): Response {
  return Response.json({ error: { code, message } } satisfies ApiError, { status });
}

type Route = { method: "GET" | "POST"; run: () => Response };

export function createHandler(deps: Deps): (request: Request) => Promise<Response> {
  const health: Health = { ok: true, model: deps.modelConfigured, monid: deps.monidConfigured, allowance: null };
  const routes: Record<string, Route> = {
    "/api/health": { method: "GET", run: () => Response.json(health) },
  };
  return async (request) => {
    // First of all, before the route is looked up or the body is read.
    if (request.method === "POST" && request.headers.get("origin") !== deps.allowedOrigin) {
      return errorResponse(403, "forbidden-origin", "This origin may not call the API");
    }
    const { pathname } = new URL(request.url);
    const route = routes[pathname];
    if (!route) return errorResponse(404, "not-found", `No route for ${pathname}`);
    if (request.method !== route.method) {
      return errorResponse(405, "method-not-allowed", `${pathname} accepts ${route.method} only`);
    }
    return route.run();
  };
}

export const handle: (request: Request) => Promise<Response> = createHandler({
  // Unset means local dev (the Vite origin); production sets it, or every POST is refused.
  allowedOrigin: process.env.ALLOWED_ORIGIN || "http://127.0.0.1:5283",
  modelConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
  monidConfigured: Boolean(process.env.MONID_API_KEY),
});
