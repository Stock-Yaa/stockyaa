import Anthropic from "@anthropic-ai/sdk";
import type { KeyProblem, PhotoAnswer, PhotoQuestion, VisionError } from "./photo-reader";

/* Reads a photo with Anthropic's Claude; see lib/photo-reader.ts. Server-only. */

const MODEL = process.env.ANTHROPIC_VISION_MODEL || "claude-opus-5-6";
// For all tries together; the route that calls this may run for 120 seconds.
const TIMEOUT_MS = 100_000;
const CHECK_TIMEOUT_MS = 10_000;
const MAX_RATE_LIMIT_WAIT_MS = 10_000;
// A full page of 60 rows is about 6,000 tokens; the rest is for reasoning.
const MAX_OUTPUT_TOKENS = 20_000;

type ImageType = Anthropic.Beta.BetaBase64ImageSource["media_type"];

// Only the pharmacy's key: never a token that happens to be set on the server.
// The library's own retries are off, because it waits as long as it is told to:
// with a reached monthly limit that is until the page gives up.
const clientFor = (key: string, timeout: number) =>
  new Anthropic({ apiKey: key, authToken: null, timeout, maxRetries: 0 });

/** What went wrong, in the words the app has a message for. */
export function anthropicError(error: unknown): VisionError {
  // No answer at all: no network, or no time left.
  if (error instanceof Anthropic.APIConnectionError || error instanceof Anthropic.APIUserAbortError) {
    return "unreachable";
  }
  if (!(error instanceof Anthropic.APIError)) return "failed";
  const { status, type, errorCode } = error;
  if (status === 401 || status === 403) return "keyRejected";
  if (status === 402 || type === "billing_error") return "noCredit";
  // The monthly cap of the account's own tier.
  if (errorCode === "enforced_spend_limit_reached") return "spendLimit";
  if (status === 400) {
    // A limit the pharmacy set itself, and an empty account, can come as an
    // ordinary 400 without a code; the documented wording tells them apart.
    if (/usage limits/i.test(error.message)) return "spendLimit";
    if (/credit balance/i.test(error.message)) return "noCredit";
    return "failed";
  }
  if (status === 404) return "noModel";
  // An error in the middle of an answer has a type, but the status of the answer.
  if (status === 429 || (status ?? 0) >= 500) return "tooBusy";
  if (type === "rate_limit_error" || type === "overloaded_error" || type === "api_error") return "tooBusy";
  return "failed";
}

function report(error: unknown) {
  // Never log the key; the message says what was wrong with the request.
  const detail = error instanceof Anthropic.APIError ? [error.status, error.message.slice(0, 500)] : [error];
  console.error("Anthropic", ...detail);
}

export async function askAnthropic(key: string, question: PhotoQuestion): Promise<PhotoAnswer> {
  const client = clientFor(key, TIMEOUT_MS);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  // Streamed, so a long answer does not look like a dead connection.
  const ask = () =>
    client.beta.messages
      .stream(
        {
          model: MODEL,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: question.instructions,
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: question.mimeType as ImageType,
                    data: Buffer.from(question.photo).toString("base64"),
                  },
                },
                { type: "text", text: "Copy this photo as instructed." },
              ],
            },
          ],
          output_config: { effort: "medium", format: { type: "json_schema", schema: question.schema } },
          // Another Claude model answers if a safety filter stops this one by mistake.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        },
        { signal },
      )
      .finalMessage();

  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await ask().catch(async (error: unknown) => {
      // Several pages at once can pass the requests-per-minute limit; that one is worth a second try.
      if (anthropicError(error) !== "tooBusy") throw error;
      const headers = error instanceof Anthropic.APIError ? error.headers : undefined;
      const seconds = Number(headers?.get("retry-after")) || 3;
      await new Promise((resolve) => setTimeout(resolve, Math.min(seconds * 1000, MAX_RATE_LIMIT_WAIT_MS)));
      return ask();
    });
  } catch (error) {
    report(error);
    return { ok: false, error: anthropicError(error) };
  }

  // A cut-off answer would silently lose rows, so it counts as failed.
  if (message.stop_reason !== "end_turn") {
    console.error("Anthropic stopped:", message.stop_reason);
    return { ok: false, error: "failed" };
  }
  const text = message.content.findLast((block) => block.type === "text")?.text;
  return text ? { ok: true, text } : { ok: false, error: "failed" };
}

/** Looks up the model that reads photos, which also shows that the key may use it. */
export async function checkAnthropicKey(key: string): Promise<KeyProblem> {
  try {
    await clientFor(key, CHECK_TIMEOUT_MS).models.retrieve(MODEL);
    return null;
  } catch (error) {
    report(error);
    const status = error instanceof Anthropic.APIError ? error.status : undefined;
    return { error: anthropicError(error), status };
  }
}
