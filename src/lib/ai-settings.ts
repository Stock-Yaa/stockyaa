import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { aiSettings } from "@/db/schema";
import type { AiProvider } from "./ai-providers";

/** What a pharmacy's AI settings look like to the app; the key itself stays out. */
export type AiSettings = {
  /** The AI provider in use. */
  provider: AiProvider;
  /** Last characters of each saved key, e.g. "x7Qa"; null when none is saved. */
  savedKeys: Record<AiProvider, string | null>;
  /** The provider in use has a key, so photos can be read. */
  hasKey: boolean;
  predictionsEnabled: boolean;
  expiryEnabled: boolean;
};

/** A pharmacy's AI settings, or the defaults (no key, every feature on). */
export async function getAiSettings(db: DbOrTx, pharmacyId: string): Promise<AiSettings> {
  const [row] = await db
    .select({
      provider: aiSettings.provider,
      openaiKey: aiSettings.openaiKey,
      openaiKeyHint: aiSettings.openaiKeyHint,
      anthropicKey: aiSettings.anthropicKey,
      anthropicKeyHint: aiSettings.anthropicKeyHint,
      predictionsEnabled: aiSettings.predictionsEnabled,
      expiryEnabled: aiSettings.expiryEnabled,
    })
    .from(aiSettings)
    .where(eq(aiSettings.pharmacyId, pharmacyId))
    .limit(1);
  const provider = row?.provider ?? "openai";
  const savedKeys = {
    openai: row?.openaiKey ? (row.openaiKeyHint ?? "") : null,
    anthropic: row?.anthropicKey ? (row.anthropicKeyHint ?? "") : null,
  };
  return {
    provider,
    savedKeys,
    hasKey: savedKeys[provider] !== null,
    predictionsEnabled: row?.predictionsEnabled ?? true,
    expiryEnabled: row?.expiryEnabled ?? true,
  };
}
