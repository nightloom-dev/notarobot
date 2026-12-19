// One Monid run: POST https://api.monid.ai/v1/run (https://monid.ai/openapi.json). The key comes from
// MONID_API_KEY and goes only into the Authorization header, never into an error.

/** One Monid call: `POST https://api.monid.ai/v1/run`. */
export type MonidCall = {
  provider: string;
  endpoint: string;
  input: { body?: unknown; queryParams?: Record<string, string>; pathParams?: Record<string, string> };
  /** Most Monid may charge for this call, in USD. */
  maxCost: number;
};

const URL_RUN = "https://api.monid.ai/v1/run";
const USD_PER_UNIT: Record<string, number> = { MICRO_DOLLAR: 1e-6, CENT: 0.01, DOLLAR: 1 };

/** What a finished run cost: `cost.value` in USD, or the deprecated `billing.reportedCost`. */
function costOf(body: any): number {
  if (typeof body?.cost?.value === "number") return body.cost.value;
  const reported = body?.billing?.reportedCost;
  return typeof reported?.value === "number" ? reported.value * (USD_PER_UNIT[reported.unit] ?? 0) : 0;
}

/**
 * Runs one endpoint and returns its output and what it cost. Throws when the key is missing, Monid
 * refuses the run (over `maxCost`, budget, auth), the run did not complete, or the provider answered
 * an error status (a GitHub 404 included): the caller treats a throw as "no Monid facts".
 */
export async function runMonid(call: MonidCall, signal?: AbortSignal): Promise<{ output: unknown; costUsd: number }> {
  const key = process.env.MONID_API_KEY;
  if (!key) throw new Error("MONID_API_KEY is not set");
  const response = await fetch(URL_RUN, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ provider: call.provider, endpoint: call.endpoint, input: call.input, maxCost: call.maxCost }),
    signal,
  });
  const body: any = await response.json().catch(() => null);
  const tool = `${call.provider} ${call.endpoint}`;
  if (!response.ok) throw new Error(`Monid answered ${response.status} for ${tool}: ${body?.errorCode ?? "no error code"}`);
  if (body?.status !== "COMPLETED") throw new Error(`Monid run of ${tool} ended ${body?.status}`);
  const provider = body.providerResponse?.httpStatus;
  if (typeof provider === "number" && provider >= 400) throw new Error(`${tool} answered ${provider}`);
  return { output: body.output ?? null, costUsd: costOf(body) };
}
