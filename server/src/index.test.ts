import { describe, expect, it } from "vitest";
import { Health } from "../../packages/api/src/index.ts";
import { createHandler, type Deps } from "./index.ts";

const ORIGIN = "https://notarobot.example";

function setup(deps: Partial<Deps> = {}) {
  const handle = createHandler({ allowedOrigin: ORIGIN, modelConfigured: false, monidConfigured: false, ...deps });
  return (path: string, init?: RequestInit) => handle(new Request(`http://localhost${path}`, init));
}

describe("router", () => {
  it("GET /api/health says which keys are set, and never a key", async () => {
    const response = await setup({ modelConfigured: true })("/api/health");
    expect(response.status).toBe(200);
    expect(Health.parse(await response.json())).toEqual({ ok: true, model: true, monid: false, allowance: null });
  });

  it("POST from another origin, or with no Origin, is refused on every path", async () => {
    const call = setup();
    for (const headers of [{ origin: "https://evil.example" }, { origin: `${ORIGIN}.evil.example` }, {}]) {
      for (const path of ["/api/health", "/api/screen", "/"]) {
        const response = await call(path, { method: "POST", headers, body: "{}" });
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ error: { code: "forbidden-origin" } });
      }
    }
  });

  it("answers 404 with the error envelope for unknown paths", async () => {
    const response = await setup()("/api/nope");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: "not-found", message: "No route for /api/nope" } });
  });
});
