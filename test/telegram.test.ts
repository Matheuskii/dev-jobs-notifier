import assert from "node:assert/strict";
import { test } from "node:test";
import { runBot } from "../src/bot.ts";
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

test("acknowledges one search and suppresses repeated commands across polling batches", async t => {
  const now = Date.parse("2026-12-30T20:00:00Z");
  t.mock.method(Date, "now", () => now);
  const update = (id: number, text: string, seconds: number, chat = 42) => ({
    update_id: id,
    message: { chat: { id: chat }, text, date: now / 1000 + seconds }
  });
  const batches = [
    [update(1, "/vagas", 0, 99), update(2, "/vagas", 0), update(3, "/vagas", 1)],
    [update(4, "/vagas", 14), update(5, "/perfil", 1), update(6, "/perfil", 2), update(7, "/ajuda", 3)]
  ];
  const events: string[] = [];
  const targets: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (url.endsWith("/getUpdates")) {
      const result = batches.shift();
      // O conflito encerra o long polling depois dos dois lotes simulados.
      if (!result) return Response.json({ ok: false }, { status: 409 });
      return Response.json({ ok: true, result });
    }
    if (url.endsWith("/sendMessage")) {
      const body = JSON.parse(String(options.body));
      targets.push(body.chat_id);
      events.push(body.text);
      return Response.json({ ok: true });
    }
    if (url.startsWith("https://api.github.com/")) {
      events.push("search");
      return Response.json([]);
    }
    if (url.includes("pandape.") || url.includes("vagas.com.br")) {
      return new Response("Nenhuma vaga");
    }
    if (url.includes("lever.co")) return Response.json([]);
    if (url.includes("smartrecruiters.com")) return Response.json({ content: [] });
    if (url.includes("greenhouse.io") || url.includes("ashbyhq.com")) return Response.json({ jobs: [] });
    return Response.json({ data: [], pagination: { total: 0, limit: 100, offset: 0 } });
  });

  const config = { botToken: "fake-token", chatId: "42", githubToken: undefined, dryRun: false };
  await assert.rejects(runBot(config), /Conflito/);
  assert.deepEqual(events.slice(0, 3), [
    "calma parsa 2 seconds", "search", "Nenhuma vaga corresponde aos perfis agora."
  ]);
  assert.match(events[3], /Backend Java/);
  assert.match(events[4], /www\.infojobs\.com\.br/);
  assert.match(events[4], /www\.catho\.com\.br/);
  assert.match(events[4], /www\.google\.com\/search/);
  assert.deepEqual(targets, ["42", "42", "42", "42"]);
});
