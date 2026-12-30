import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, formatMessage, sendMessage } from "../src/telegram.ts";
import type { Match } from "../src/types.ts";

const match: Match = {
  job: {
    id: "1",
    source: "gupy",
    title: "Java <Jr>",
    company: "A & B",
    url: "https://example.org/vaga?a=1&b=2",
    city: "Osasco",
    workMode: "hybrid",
    labels: [],
    description: "",
    publishedAt: "2026-12-30T20:00:00Z",
    deadline: null
  },
  profileId: "backend",
  resume: "Backend Java",
  score: 75,
  matchedSkills: ["java"]
};

test("escapes HTML in job fields and preserves the message markup", () => {
  assert.equal(escapeHtml("<A & B>"), "&lt;A &amp; B&gt;");
  assert.equal(formatMessage(match), [
    "<b>Java &lt;Jr&gt;</b>",
    "A &amp; B",
    "Híbrido · Osasco",
    "Pontuação: 75/100",
    "Habilidades: java",
    "Currículo sugerido: Backend Java",
    "https://example.org/vaga?a=1&amp;b=2"
  ].join("\n"));
});

test("sends HTML and retries when Telegram returns a rate limit", async t => {
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    requests.push(JSON.parse(String(options.body)));
    if (requests.length === 1) {
      return Response.json({ ok: false, parameters: { retry_after: 1 } }, { status: 429 });
    }
    return Response.json({ ok: true });
  });
  await sendMessage("fake-token", "42", "Vaga");
  const payload = { chat_id: "42", text: "Vaga", parse_mode: "HTML" };
  assert.deepEqual(requests, [payload, payload]);
});

test("requires confirmation even when HTTP status is 200", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: false }));
  await assert.rejects(sendMessage("fake-token", "42", "Vaga"), /não confirmou/);
});

test("keeps the bot token and request URL out of network errors", async t => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    throw new Error("Network error: " + url);
  });
  await assert.rejects(sendMessage("fake-token", "42", "Vaga"), (error: Error) => {
    assert.doesNotMatch(error.message, /fake-token|api\.telegram\.org/);
    return true;
  });
});
