"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { aiSettings } from "@/db/schema";
import { getT } from "@/i18n/server";
import type { ActionState } from "@/lib/action";
import { canSwitchBranch } from "@/lib/active-branch";
import { AI_PROVIDER_INFO, AI_PROVIDERS, providerOfKey, type AiProvider } from "@/lib/ai-providers";
import { requirePharmacy } from "@/lib/auth";
import { checkKey } from "@/lib/photo-reader";
import { MissingEncryptionSecretError, decryptSecret, encryptSecret } from "@/lib/secrets";
import { checkbox, formToObject } from "@/lib/validation";

const providerSchema = z.enum(AI_PROVIDERS);
const settingsSchema = z.object({
  provider: providerSchema,
  predictionsEnabled: checkbox,
  expiryEnabled: checkbox,
});

/** Only pharmacy admins manage the AI settings. */
async function requireAdmin() {
  const ctx = await requirePharmacy();
  return canSwitchBranch(ctx.user) ? ctx : null;
}

type T = Awaited<ReturnType<typeof getT>>;

/** What is wrong with a typed key, or null when it is one of this provider's. */
function keyFault(t: T, provider: AiProvider, key: string): string | null {
  const owner = providerOfKey(key);
  if (owner === provider) return null;
  const { name, keyExample } = AI_PROVIDER_INFO[provider];
  return owner
    ? t("aiSettings.otherProvidersKey", { provider: name, other: AI_PROVIDER_INFO[owner].name })
    : t("aiSettings.invalidKey", { provider: name, example: keyExample.replace("…", "") });
}

async function savedRow(pharmacyId: string) {
  const db = await getDb();
  const [row] = await db
    .select({
      provider: aiSettings.provider,
      openai: aiSettings.openaiKey,
      anthropic: aiSettings.anthropicKey,
    })
    .from(aiSettings)
    .where(eq(aiSettings.pharmacyId, pharmacyId))
    .limit(1);
  return row;
}

const typedKey = (formData: FormData, provider: AiProvider) =>
  String(formData.get(`${provider}Key`) ?? "").trim();

/** The columns of one provider's key. */
const keyColumns = (provider: AiProvider, key: string | null, hint: string | null) =>
  provider === "anthropic"
    ? { anthropicKey: key, anthropicKeyHint: hint }
    : { openaiKey: key, openaiKeyHint: hint };

/**
 * Saves the chosen provider, its key when one was typed (blank keeps the saved
 * one) and the feature switches. The other provider's key stays as it is.
 */
export async function saveAiSettings(formData: FormData): Promise<ActionState> {
  const t = await getT();
  const ctx = await requireAdmin();
  if (!ctx) return { ok: false, message: t("aiSettings.adminOnly") };

  const parsed = settingsSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, message: t("common.somethingWrong") };
  const { provider } = parsed.data;
  // The form has one key field, named after the provider it belongs to.
  const field = `${provider}Key`;
  const key = typedKey(formData, provider);
  // Also as a message: the save button is far below the key field.
  const refuse = (message: string) => ({ ok: false, message, fieldErrors: { [field]: message } });

  let keyFields = {};
  if (key) {
    const fault = keyFault(t, provider, key);
    if (fault) return refuse(fault);
    try {
      keyFields = keyColumns(provider, encryptSecret(key), key.slice(-4));
    } catch (error) {
      if (error instanceof MissingEncryptionSecretError) {
        return { ok: false, message: t("aiSettings.noEncryptionSecret") };
      }
      throw error;
    }
  } else {
    // Switching to a provider without a key would stop the photo reading.
    const saved = await savedRow(ctx.pharmacy.id);
    if (provider !== (saved?.provider ?? "openai") && !saved?.[provider]) {
      return refuse(t("aiSettings.keyNeeded", { provider: AI_PROVIDER_INFO[provider].name }));
    }
  }

  const values = { ...parsed.data, ...keyFields, updatedBy: ctx.user.id, updatedAt: new Date() };
  const db = await getDb();
  await db
    .insert(aiSettings)
    .values({ pharmacyId: ctx.pharmacy.id, ...values })
    .onConflictDoUpdate({ target: aiSettings.pharmacyId, set: values });

  revalidatePath("/ai", "layout");
  return { ok: true, message: t("aiSettings.saved") };
}

export async function removeAiKey(rawProvider: AiProvider): Promise<ActionState> {
  const t = await getT();
  const ctx = await requireAdmin();
  if (!ctx) return { ok: false, message: t("aiSettings.adminOnly") };
  const provider = providerSchema.parse(rawProvider);
  const db = await getDb();
  await db
    .update(aiSettings)
    .set({ ...keyColumns(provider, null, null), updatedBy: ctx.user.id, updatedAt: new Date() })
    .where(eq(aiSettings.pharmacyId, ctx.pharmacy.id));
  revalidatePath("/ai", "layout");
  return { ok: true, message: t("aiSettings.keyRemoved", { provider: AI_PROVIDER_INFO[provider].name }) };
}

/**
 * Checks a key with its provider, which costs nothing. Tests the key typed in
 * the form, or the provider's saved one when the field is blank. Saves nothing.
 * Takes FormData because `next dev` logs plain arguments, and a key must not be.
 */
export async function testAiKey(formData: FormData): Promise<ActionState> {
  const t = await getT();
  const ctx = await requireAdmin();
  if (!ctx) return { ok: false, message: t("aiSettings.adminOnly") };
  const provider = providerSchema.parse(formData.get("provider"));

  let key: string | null = typedKey(formData, provider);
  if (key) {
    const fault = keyFault(t, provider, key);
    if (fault) return { ok: false, message: fault };
  } else {
    const stored = (await savedRow(ctx.pharmacy.id))?.[provider];
    if (!stored) return { ok: false, message: t("aiSettings.enterKeyFirst") };
    key = decryptSecret(stored);
    if (!key) return { ok: false, message: t("aiSettings.keyUnreadable") };
  }

  const { name } = AI_PROVIDER_INFO[provider];
  const problem = await checkKey(provider, key);
  if (!problem) return { ok: true, message: t("aiSettings.testOk", { provider: name }) };
  const { error, status = 0 } = problem;
  const fail = (message: string) => ({ ok: false, message });
  if (error === "keyRejected") return fail(t("aiSettings.testUnauthorized", { provider: name }));
  if (error === "noModel") return fail(t("aiSettings.noModel", { provider: name }));
  if (error === "unreachable") return fail(t("aiSettings.testUnreachable", { provider: name }));
  // The key was accepted, but the account is out of credit or rate limited.
  if (error === "noCredit" || error === "spendLimit" || status === 429) {
    return fail(t("aiSettings.testQuota", { provider: name }));
  }
  return fail(t("aiSettings.testFailed", { provider: name, status }));
}
