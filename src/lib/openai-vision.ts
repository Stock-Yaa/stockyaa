import type { KeyProblem, PhotoAnswer, PhotoQuestion } from "./photo-reader";

/*
 * Reads a photo with OpenAI; see lib/photo-reader.ts. Server-only. Nothing is
 * stored at OpenAI (`store: false`).
 */

const BASE_URL = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
const MODEL = process.env.OPENAI_VISION_MODEL || "gpt-6.1-terra";
// For all tries together; the route that calls this may run for 120 seconds.
const TIMEOUT_MS = 100_000;
const CHECK_TIMEOUT_MS = 10_000;
const MAX_RATE_LIMIT_WAIT_MS = 10_000;
// A full page of 60 rows is about 6,000 tokens; the rest is for reasoning.
const MAX_OUTPUT_TOKENS = 20_000;

/**
 * How closely the model looks. "original" keeps the small print of a dense
 * bill; "high" may shrink the photo first, but every vision model knows it.
 */
type Detail = "original" | "high";
let detail: Detail = "original";

/** The part of a Responses API answer this file uses. */
type ResponsesAnswer = {
  status?: string;
  output?: { type: string; content?: { type: string; text?: string }[] }[];
};

export async function askOpenAi(key: string, input: PhotoQuestion): Promise<PhotoAnswer> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const imageUrl = `data:${input.mimeType};base64,${Buffer.from(input.photo).toString("base64")}`;
  const ask = (imageDetail: Detail) =>
    fetch(`${BASE_URL}/responses`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal,
      cache: "no-store",
      body: JSON.stringify({
        model: MODEL,
        store: false,
        max_output_tokens: MAX_OUTPUT_TOKENS,
        instructions: input.instructions,
        input: [
          { role: "user", content: [{ type: "input_image", image_url: imageUrl, detail: imageDetail }] },
        ],
        text: { format: { type: "json_schema", name: input.schemaName, strict: true, schema: input.schema } },
      }),
    });

  let answer: ResponsesAnswer;
  try {
    let waited = false;
    for (;;) {
      const used = detail;
      const response = await ask(used);
      if (response.ok) {
        answer = (await response.json()) as ResponsesAnswer;
        break;
      }
      // Never log the key; the body says what was wrong with the request.
      const problem = (await response.text()).slice(0, 500);
      if (response.status === 400 && used === "original" && /detail/i.test(problem)) {
        // This model does not know "original"; do not ask for it again.
        detail = "high";
        continue;
      }
      // Several pages at once can pass the requests-per-minute limit; an empty account or a reached monthly limit cannot wait it out.
      const spendLimit = /(spend|usage)_limit_exceeded/.test(problem);
      const noCredit = /insufficient_quota|credit_balance_exhausted/.test(problem);
      if (response.status === 429 && !waited && !noCredit && !spendLimit) {
        waited = true;
        const seconds = Number(response.headers.get("retry-after")) || 3;
        await new Promise((resolve) => setTimeout(resolve, Math.min(seconds * 1000, MAX_RATE_LIMIT_WAIT_MS)));
        continue;
      }
      console.error("OpenAI", response.status, problem);
      if (response.status === 401 || response.status === 403) return { ok: false, error: "keyRejected" };
      if (response.status === 404) return { ok: false, error: "noModel" };
      if (response.status === 429) {
        return { ok: false, error: spendLimit ? "spendLimit" : noCredit ? "noCredit" : "tooBusy" };
      }
      return { ok: false, error: response.status >= 500 ? "tooBusy" : "failed" };
    }
  } catch (error) {
    console.error("OpenAI", error instanceof Error ? error.name : error);
    return { ok: false, error: "unreachable" };
  }

  // A cut-off answer would silently lose rows, so it counts as failed.
  if (answer.status !== "completed") return { ok: false, error: "failed" };
  const output = (answer.output ?? [])
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? [])
    .find((part) => part.type === "output_text")?.text;
  return output ? { ok: true, text: output } : { ok: false, error: "failed" };
}

/** Lists the models the key can use: free, and only works with a valid key. */
export async function checkOpenAiKey(key: string): Promise<KeyProblem> {
  try {
    const response = await fetch(`${BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      cache: "no-store",
    });
    if (response.ok) return null;
    const { status } = response;
    // The key was accepted, but the account is out of credit or rate limited.
    return { status, error: status === 401 ? "keyRejected" : status === 429 ? "tooBusy" : "failed" };
  } catch {
    return { error: "unreachable" };
  }
}
