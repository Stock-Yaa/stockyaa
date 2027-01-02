/*
 * The AI providers a pharmacy can choose between. Each pharmacy pays with its
 * own key. Pure and client-safe: names and links are brands and addresses, so
 * they are the same in every language.
 *
 * To add one: a name here, two columns in `ai_settings`, and a reader like
 * lib/openai-vision.ts in lib/photo-reader.ts.
 */

export const AI_PROVIDERS = ["openai", "anthropic"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const AI_PROVIDER_INFO: Record<
  AiProvider,
  { name: string; product: string; keyExample: string; keysUrl: string; createButton: string; billingUrl: string }
> = {
  openai: {
    name: "OpenAI",
    product: "ChatGPT",
    keyExample: "sk-…",
    keysUrl: "https://platform.openai.com/api-keys",
    createButton: "Create new secret key",
    billingUrl: "https://platform.openai.com/settings/organization/billing",
  },
  anthropic: {
    name: "Anthropic",
    product: "Claude",
    keyExample: "sk-ant-…",
    keysUrl: "https://platform.claude.com/keys/api-keys",
    createButton: "Create key",
    billingUrl: "https://platform.claude.com/spending/billing",
  },
};

// Anthropic's admin keys and the tokens of a claude.ai login cannot read photos.
const KEY_PATTERNS: Record<AiProvider, RegExp> = {
  openai: /^sk-(?!ant-)[A-Za-z0-9_-]{20,300}$/,
  anthropic: /^sk-ant-(?!admin|oat|ort)[A-Za-z0-9_-]{20,300}$/,
};

/** Whose API key this looks like, or null when it is no usable key at all. */
export function providerOfKey(key: string): AiProvider | null {
  return AI_PROVIDERS.find((provider) => KEY_PATTERNS[provider].test(key)) ?? null;
}
