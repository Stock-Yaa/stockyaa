import type { z } from "zod";
import type { DbOrTx } from "@/db";
import { aiSettings } from "@/db/schema";
import { eq } from "drizzle-orm";
import { strictJsonSchema } from "./bill-read";
import { decryptSecret } from "./secrets";

/*
 * Reads one photo with OpenAI, using the pharmacy's own key, and returns data
 * in a fixed shape. Server-only. Nothing is stored at OpenAI (`store: false`).
 */

const BASE_URL = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
const MODEL = process.env.OPENAI_VISION_MODEL || "gpt-6.1-terra";
// For all tries together; the route that calls this may run for 120 seconds.
const TIMEOUT_MS = 100_000;
const MAX_RATE_LIMIT_WAIT_MS = 10_000;
// A full page of 60 rows is about 6,000 tokens; the rest is for reasoning.
const MAX_OUTPUT_TOKENS = 20_000;

export type VisionError =
  | "noKey"
  | "keyUnreadable"
  | "keyRejected"
  | "noCredit"
  | "spendLimit"
  | "tooBusy"
  | "unreachable"
  | "failed";

export type VisionResult<T> = { ok: true; data: T } | { ok: false; error: VisionError };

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

export async function readPhoto<T>(
  db: DbOrTx,
  pharmacyId: string,
  input: { instructions: string; schemaName: string; schema: z.ZodType<T>; photo: Uint8Array; mimeType: string },
): Promise<VisionResult<T>> {
  const [row] = await db
    .select({ openaiKey: aiSettings.openaiKey })
    .from(aiSettings)
    .where(eq(aiSettings.pharmacyId, pharmacyId))
    .limit(1);
  if (!row?.openaiKey) return { ok: false, error: "noKey" };
  const key = decryptSecret(row.openaiKey);
  if (!key) return { ok: false, error: "keyUnreadable" };

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const imageUrl = `data:${input.mimeType};base64,${Buffer.from(input.photo).toString("base64")}`;
  const schema = strictJsonSchema(input.schema);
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
        text: { format: { type: "json_schema", name: input.schemaName, strict: true, schema } },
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
      if (response.status === 429) {
        return { ok: false, error: spendLimit ? "spendLimit" : noCredit ? "noCredit" : "tooBusy" };
      }
      return { ok: false, error: "failed" };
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
  if (!output) return { ok: false, error: "failed" };
  try {
    const parsed = input.schema.safeParse(JSON.parse(output));
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: "failed" };
  } catch {
    return { ok: false, error: "failed" };
  }
}
