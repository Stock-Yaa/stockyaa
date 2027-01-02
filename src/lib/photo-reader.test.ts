import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { z } from "zod";
import type { DbOrTx } from "@/db";
import { AI_PROVIDERS, providerOfKey, type AiProvider } from "./ai-providers";
import { checkKey, readPhoto, type VisionError } from "./photo-reader";
import { encryptSecret } from "./secrets";

/* The providers are played by a fake `fetch`: nothing leaves this computer. */

const OPENAI_KEY = "sk-proj-test000000000000000000000000";
const ANTHROPIC_KEY = "sk-ant-api03-test00000000000000000000";
const SHAPE = z.object({ lot: z.string().nullable() });

type Call = { url: string; headers: Headers; body: Record<string, unknown> | null };
let calls: Call[] = [];
let answers: (() => Response)[] = [];
const real = { fetch: globalThis.fetch, error: console.error, env: { ...process.env } };

before(() => {
  process.env.ENCRYPTION_SECRET = "only-for-tests";
  delete process.env.ANTHROPIC_BASE_URL;
  console.error = () => {};
  globalThis.fetch = async (input, init) => {
    calls.push({
      url: String(input instanceof Request ? input.url : input),
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    if (!answer) throw new TypeError("fetch failed");
    return answer();
  };
});
after(() => {
  globalThis.fetch = real.fetch;
  console.error = real.error;
  process.env = real.env;
});
beforeEach(() => {
  calls = [];
  answers = [];
});

const json = (status: number, body: unknown, headers = {}) => () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const openAiText = (text: string, status = "completed") =>
  json(200, { status, output: [{ type: "message", content: [{ type: "output_text", text }] }] });

/** An answer of Claude as it is streamed: thinking first, then the text. */
const claudeText = (text: string, stopReason = "end_turn") => () => {
  const events: { type: string; [key: string]: unknown }[] = [
    {
      type: "message_start",
      message: {
        id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: text.slice(0, 5) } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: text.slice(5) } },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 9 } },
    { type: "message_stop" },
  ];
  const body = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
};
// So that a second try does not make these tests wait.
const SOON = { "retry-after": "0.01" };
const claudeError = (status: number, type: string, message: string, more = {}) =>
  json(status, { type: "error", error: { type, message, ...more } }, SOON);

type Row = { provider: AiProvider; openaiKey: string | null; anthropicKey: string | null };
function fakeDb(row?: Row): DbOrTx {
  const query = { from: () => query, where: () => query, limit: async () => (row ? [row] : []) };
  return { select: () => query } as unknown as DbOrTx;
}
const bothKeys = (provider: AiProvider): Row => ({
  provider,
  openaiKey: encryptSecret(OPENAI_KEY),
  anthropicKey: encryptSecret(ANTHROPIC_KEY),
});
const read = (row?: Row) =>
  readPhoto(fakeDb(row), "pharmacy", {
    instructions: "Copy the lot.",
    schemaName: "lot",
    schema: SHAPE,
    photo: new Uint8Array([1, 2, 3]),
    mimeType: "image/jpeg",
  });
async function errorOf(row: Row): Promise<VisionError | null> {
  const result = await read(row);
  return result.ok ? null : result.error;
}

test("a key belongs to the provider whose format it has", () => {
  assert.equal(providerOfKey(OPENAI_KEY), "openai");
  assert.equal(providerOfKey("sk-0000000000000000000000000000"), "openai");
  assert.equal(providerOfKey(ANTHROPIC_KEY), "anthropic");
  // An admin key and the tokens of a claude.ai login cannot read photos.
  assert.equal(providerOfKey("sk-ant-admin01-00000000000000000000"), null);
  assert.equal(providerOfKey("sk-ant-oat01-0000000000000000000000"), null);
  assert.equal(providerOfKey("sk-short"), null);
  assert.equal(providerOfKey("hello"), null);
  assert.equal(providerOfKey(""), null);
});

test("the photo goes to the chosen provider only, with that provider's key", async () => {
  answers = [openAiText('{"lot":"A1"}')];
  assert.deepEqual(await read(bothKeys("openai")), { ok: true, data: { lot: "A1" } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.openai.com/v1/responses");
  assert.equal(calls[0].headers.get("authorization"), `Bearer ${OPENAI_KEY}`);

  calls = [];
  answers = [claudeText('{"lot":"A1"}')];
  assert.deepEqual(await read(bothKeys("anthropic")), { ok: true, data: { lot: "A1" } });
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).origin, "https://api.anthropic.com");
  assert.equal(calls[0].headers.get("authorization"), `Bearer ${ANTHROPIC_KEY}`);
});

test("both providers get the same instructions and the same schema", async () => {
  answers = [openAiText('{"lot":null}')];
  await read(bothKeys("openai"));
  answers = [claudeText('{"lot":null}')];
  await read(bothKeys("anthropic"));
  const [openai, claude] = calls.map((call) => call.body as Record<string, never>);
  assert.equal(openai["instructions"], "Copy the lot.");
  assert.equal(claude["system"], "Copy the lot.");
  const schema = (openai["text"] as { format: { schema: unknown } }).format.schema;
  assert.deepEqual((claude["output_config"] as { format: unknown }).format, { type: "json_schema", schema });
});

test("without settings or a readable key nothing is sent", async () => {
  assert.deepEqual(await read(), { ok: false, error: "noKey", provider: "openai" });
  // The other provider's key is never used instead.
  assert.deepEqual(await read({ ...bothKeys("anthropic"), anthropicKey: null }), {
    ok: false,
    error: "noKey",
    provider: "anthropic",
  });
  assert.equal(await errorOf({ ...bothKeys("anthropic"), anthropicKey: "v1.broken" }), "keyUnreadable");
  assert.equal(calls.length, 0);
});

test("an answer that is cut off, refused or misshapen is not used", async () => {
  for (const stop of ["max_tokens", "refusal", "schema_enforcement_failed"]) {
    answers = [claudeText('{"lot":"A1"}', stop)];
    assert.equal(await errorOf(bothKeys("anthropic")), "failed", stop);
  }
  answers = [openAiText('{"lot":"A1"}', "incomplete")];
  assert.equal(await errorOf(bothKeys("openai")), "failed");
  for (const text of ['{"lot":', '{"lot":5}', "{}"]) {
    answers = [claudeText(text)];
    assert.equal(await errorOf(bothKeys("anthropic")), "failed", text);
    answers = [openAiText(text)];
    assert.equal(await errorOf(bothKeys("openai")), "failed", text);
  }
});

test("Anthropic's errors become the right message", async () => {
  const cases: [VisionError, () => Response][] = [
    ["keyRejected", claudeError(401, "authentication_error", "invalid x-api-key")],
    ["noCredit", claudeError(402, "billing_error", "There is a problem with your billing.")],
    ["noCredit", claudeError(400, "invalid_request_error", "Your credit balance is too low to access the API.")],
    ["spendLimit", claudeError(400, "invalid_request_error", "You have reached your specified API usage limits.")],
    [
      "spendLimit",
      claudeError(429, "rate_limit_error", "Limit reached.", {
        details: { error_code: "enforced_spend_limit_reached" },
      }),
    ],
    ["tooBusy", claudeError(429, "rate_limit_error", "Too many requests.")],
    ["tooBusy", claudeError(529, "overloaded_error", "Overloaded")],
    ["noModel", claudeError(404, "not_found_error", "model: claude-opus-5-6")],
    ["failed", claudeError(400, "invalid_request_error", "Could not process image")],
  ];
  for (const [expected, answer] of cases) {
    answers = [answer];
    assert.equal(await errorOf(bothKeys("anthropic")), expected);
  }
});

test("OpenAI's errors become the right message", async () => {
  const cases: [VisionError, () => Response][] = [
    ["keyRejected", json(401, { error: { code: "invalid_api_key" } })],
    ["noCredit", json(429, { error: { code: "insufficient_quota" } })],
    ["spendLimit", json(429, { error: { code: "project_spend_limit_exceeded" } })],
    ["noModel", json(404, { error: { code: "model_not_found" } })],
    ["tooBusy", json(503, { error: { message: "overloaded" } })],
    ["failed", json(400, { error: { message: "bad image" } })],
  ];
  for (const [expected, answer] of cases) {
    answers = [answer];
    assert.equal(await errorOf(bothKeys("openai")), expected);
  }
});

test("a busy provider gets one more try, a reached limit or empty account none", async () => {
  const busy = {
    openai: json(429, { error: { code: "rate_limit_exceeded" } }, SOON),
    anthropic: claudeError(429, "rate_limit_error", "Too many requests."),
  };
  const limit = {
    openai: json(429, { error: { code: "project_spend_limit_exceeded" } }, SOON),
    anthropic: claudeError(429, "rate_limit_error", "Limit reached.", {
      details: { error_code: "enforced_spend_limit_reached" },
    }),
  };
  const good = { openai: openAiText('{"lot":"A1"}'), anthropic: claudeText('{"lot":"A1"}') };
  for (const provider of AI_PROVIDERS) {
    calls = [];
    answers = [busy[provider], good[provider]];
    assert.equal(await errorOf(bothKeys(provider)), null, provider);
    assert.equal(calls.length, 2, provider);

    calls = [];
    answers = [busy[provider]];
    assert.equal(await errorOf(bothKeys(provider)), "tooBusy", provider);
    assert.equal(calls.length, 2, provider);

    calls = [];
    answers = [limit[provider]];
    assert.equal(await errorOf(bothKeys(provider)), "spendLimit", provider);
    assert.equal(calls.length, 1, provider);
  }
});

test("testing a key reads no photo and tells what is wrong", async () => {
  answers = [json(200, { id: "claude-opus-5-6", type: "model" })];
  assert.equal(await checkKey("anthropic", ANTHROPIC_KEY), null);
  assert.equal(new URL(calls[0].url).pathname, "/v1/models/claude-opus-5-6");
  answers = [json(200, { data: [] })];
  assert.equal(await checkKey("openai", OPENAI_KEY), null);
  assert.equal(new URL(calls[1].url).pathname, "/v1/models");

  answers = [claudeError(401, "authentication_error", "invalid x-api-key")];
  assert.deepEqual(await checkKey("anthropic", ANTHROPIC_KEY), { error: "keyRejected", status: 401 });
  answers = [json(401, {})];
  assert.deepEqual(await checkKey("openai", OPENAI_KEY), { error: "keyRejected", status: 401 });

  answers = [];
  assert.equal((await checkKey("anthropic", ANTHROPIC_KEY))?.error, "unreachable");
  assert.equal((await checkKey("openai", OPENAI_KEY))?.error, "unreachable");
});
