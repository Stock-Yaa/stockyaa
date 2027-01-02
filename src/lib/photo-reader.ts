import { eq } from "drizzle-orm";
import type { z } from "zod";
import type { DbOrTx } from "@/db";
import { aiSettings } from "@/db/schema";
import type { AiProvider } from "./ai-providers";
import { askAnthropic, checkAnthropicKey } from "./anthropic-vision";
import { strictJsonSchema } from "./bill-read";
import { askOpenAi, checkOpenAiKey } from "./openai-vision";
import { decryptSecret } from "./secrets";

/*
 * Reads one photo with the AI provider the pharmacy chose, using its own key,
 * and returns data in a fixed shape. Server-only. Every provider gets the same
 * instructions and schema, and its answer passes the same check.
 */

export type VisionError =
  | "noKey"
  | "keyUnreadable"
  | "keyRejected"
  | "noModel"
  | "noCredit"
  | "spendLimit"
  | "tooBusy"
  | "unreachable"
  | "failed";

/** A question to a provider: `schema` is a strict JSON Schema. */
export type PhotoQuestion = {
  instructions: string;
  schemaName: string;
  schema: Record<string, unknown>;
  photo: Uint8Array;
  mimeType: string;
};
/** The JSON text a provider answered with, complete but not checked yet. */
export type PhotoAnswer = { ok: true; text: string } | { ok: false; error: VisionError };
/** Why a key does not work, or null when it does. */
export type KeyProblem = { error: VisionError; status?: number } | null;

const ASK: Record<AiProvider, (key: string, question: PhotoQuestion) => Promise<PhotoAnswer>> = {
  openai: askOpenAi,
  anthropic: askAnthropic,
};
const CHECK: Record<AiProvider, (key: string) => Promise<KeyProblem>> = {
  openai: checkOpenAiKey,
  anthropic: checkAnthropicKey,
};

/** Asks the provider whether it accepts this key. Costs nothing; credit is not checked. */
export const checkKey = (provider: AiProvider, key: string) => CHECK[provider](key);

export type PhotoResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: VisionError; provider: AiProvider };

export async function readPhoto<T>(
  db: DbOrTx,
  pharmacyId: string,
  input: Omit<PhotoQuestion, "schema"> & { schema: z.ZodType<T> },
): Promise<PhotoResult<T>> {
  const [row] = await db
    .select({
      provider: aiSettings.provider,
      openaiKey: aiSettings.openaiKey,
      anthropicKey: aiSettings.anthropicKey,
    })
    .from(aiSettings)
    .where(eq(aiSettings.pharmacyId, pharmacyId))
    .limit(1);
  const provider = row?.provider ?? "openai";
  const failed = (error: VisionError) => ({ ok: false, error, provider }) as const;

  const stored = provider === "anthropic" ? row?.anthropicKey : row?.openaiKey;
  if (!stored) return failed("noKey");
  const key = decryptSecret(stored);
  if (!key) return failed("keyUnreadable");

  const answer = await ASK[provider](key, { ...input, schema: strictJsonSchema(input.schema) });
  if (!answer.ok) return failed(answer.error);
  try {
    const parsed = input.schema.safeParse(JSON.parse(answer.text));
    return parsed.success ? { ok: true, data: parsed.data } : failed("failed");
  } catch {
    return failed("failed");
  }
}
