import assert from "node:assert/strict";
import { test } from "node:test";
import { runBot, createHandler } from "../src/bot.ts";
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
    "",
    "<b>Descrição</b>",
    "Consulte o anúncio original.",
    "",
    "<b>Currículo sugerido</b> · Backend Java",
    "Compatibilidade · 75/100",
    "Java",
    "Gupy · publicada em 30/12/2026"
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
  const payload = { chat_id: "42", text: "Vaga", parse_mode: "HTML", link_preview_options: { is_disabled: true } };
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
    if (url.startsWith("https://news.google.com/")) return new Response("<channel></channel>");
    if (url.startsWith("https://api.tavily.com/")) return Response.json({ results: [] });
    if (url.endsWith(".gupy.io/")) return new Response('<script id="__NEXT_DATA__">{"props":{"pageProps":{"jobs":[]}}}</script>');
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

test("formats real sections and salary ranges without inventing benefits", () => {
  const description = "Responsabilidades e atribuiçõesRegistrar chamados;Instalar drivers." +
    "Requisitos e qualificaçõesEnsino médio completo.Conhecimento em redes." +
    "Informações adicionaisSalárioR$ 2.000,00 a R$ 2.200,00\nDas 08:00 às 17:00";
  const text = formatMessage({ ...match, job: { ...match.job, description } });
  assert.match(text, /Atividades<\/b>\nRegistrar chamados/);
  assert.match(text, /Requisitos<\/b>\nEnsino médio completo/);
  assert.match(text, /R\$ 2\.000,00 a R\$ 2\.200,00/);
  assert.match(text, /08:00 às 17:00/);
  assert.doesNotMatch(text, /Benefícios/);
  assert.ok(formatMessage({ ...match, job: { ...match.job, description: "Texto ".repeat(2000) } }).length < 4096);
});

test("shares the search cache and rejects repeated or unauthorized callbacks", async t => {
  const now = Date.parse("2026-12-30T20:00:00Z");
  let clock = now;
  t.mock.method(Date, "now", () => { clock += 1500; return clock; });
  const sent: Array<{ text: string; reply_markup?: { inline_keyboard: { callback_data: string; url: string }[][] } }> = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (url.endsWith("/sendMessage")) sent.push(JSON.parse(String(options.body)));
    return Response.json({ ok: true });
  });
  let searches = 0;
  const handle = createHandler({ botToken: "fake", chatId: "42", githubToken: undefined, dryRun: false }, async () => {
    searches++;
    return { matches: Array.from({ length: 6 }, (_, i) =>
      ({ ...match, job: { ...match.job, id: String(i), title: "Java Jr " + i, verified: true, url: "https://empresa.gupy.io/jobs/" + i } })), failed: false };
  });
  const request = { update_id: 1, message: { chat: { id: 42 }, text: "/vagas", date: now / 1000 } };
  await Promise.all([handle(request), handle(request)]);
  assert.equal(sent.length, 6);
  assert.equal(sent[1].reply_markup?.inline_keyboard[0][0].url, "https://empresa.gupy.io/jobs/0");
  const data = sent[5].reply_markup?.inline_keyboard[1][0].callback_data;
  assert.ok(data);
  const callback = { id: "a", data, from: { id: 42 }, message: { chat: { id: 42 } } };
  await handle({ update_id: 2, callback_query: { ...callback, from: { id: 43 } } });
  assert.equal(sent.length, 6);
  await handle({ update_id: 3, callback_query: callback });
  await handle({ update_id: 4, callback_query: callback });
  assert.equal(sent.length, 7);
  assert.match(sent[6].text, /Java Jr 5/);
  assert.equal(sent[6].reply_markup?.inline_keyboard.length, 2);
  clock += 30000;
  await handle({ update_id: 5, message: { ...request.message, date: clock / 1000 } });
  assert.equal(searches, 1);
  assert.equal(sent.length, 12);
  clock += 360000;
  await handle({ update_id: 6, message: { ...request.message, date: clock / 1000 } });
  assert.equal(searches, 2);
});

function conversation(t: import("node:test").TestContext) {
  const chat = { id: 42 };
  const config = { botToken: "fake", chatId: "42", githubToken: undefined, dryRun: false };
  let clock = Date.now();
  let sequence = 0;
  let searches = 0;
  let rejectAck = false;
  const sent: {
    text: string; disable_notification?: boolean;
    reply_markup?: { inline_keyboard: { callback_data?: string }[][] }
  }[] = [];
  const answers: string[] = [];
  t.mock.method(Date, "now", () => clock += 1500);
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body));
    if (url.endsWith("/sendMessage")) sent.push(payload);
    else if (url.endsWith("/answerCallbackQuery")) {
      answers.push(payload.text);
      if (rejectAck) throw new Error("timeout");
    } else throw new Error("Unexpected network request");
    return Response.json({ ok: true });
  });
  const jobs = Array.from({ length: 13 }, (_, i) => ({
    ...match, job: { ...match.job, id: String(i), title: "Java Jr " + i, verified: true,
      url: "https://empresa.gupy.io/jobs/" + i }
  }));
  const start = () => createHandler(config, async () => {
    searches++;
    return { matches: jobs.slice(), failed: true };
  });
  let handle = start();
  return {
    sent, answers, jobs, searches: () => searches,
    restart() { handle = start(); },
    offlineAck() { rejectAck = true; },
    advance(ms: number) { clock += ms; },
    command(text: string, id = 42) {
      return handle({ update_id: ++sequence, message: { chat: { id }, text, date: clock / 1000 } });
    },
    lastButton() {
      const button = sent.at(-1)?.reply_markup?.inline_keyboard.flat().find(b => b.callback_data?.startsWith("more:"));
      assert.ok(button?.callback_data);
      assert.ok(Buffer.byteLength(button.callback_data) <= 64);
      return button.callback_data;
    },
    tap(data: string) {
      return handle({ update_id: ++sequence, callback_query: {
        id: String(sequence), data, from: chat, message: { chat, reply_markup: sent.at(-1)?.reply_markup }
      } });
    },
    titles() { return sent.flatMap(s => s.text.match(/Java Jr \d+/g) ?? []); }
  };
}

test("partial results remain pageable after a minute despite a failed acknowledgement and double tap", async t => {
  const bot = conversation(t);
  await bot.command("/vagas");
  const button = bot.lastButton();
  bot.advance(60000);
  bot.offlineAck();
  await Promise.all([bot.tap(button), bot.tap(button)]);
  assert.equal(bot.searches(), 1);
  assert.deepEqual(bot.titles(), bot.jobs.slice(0, 10).map(j => j.job.title));
});

test("an expired page refreshes without repeating earlier results, including after a restart", async t => {
  const bot = conversation(t);
  await bot.command("/vagas");
  bot.advance(360000);
  await bot.tap(bot.lastButton());
  assert.equal(bot.searches(), 2);
  const button = bot.lastButton();
  bot.restart();
  bot.jobs.shift();
  await bot.tap(button);
  assert.equal(bot.searches(), 3);
  assert.deepEqual(bot.titles(), Array.from({ length: 13 }, (_, i) => "Java Jr " + i));
});

test("a legacy button can resume from the vote on the original message", async t => {
  const bot = conversation(t);
  await bot.command("/vagas");
  bot.restart();
  bot.jobs.shift();
  await bot.tap("more:01234567-89ab-cdef-0123-456789abcdef");
  assert.equal(bot.titles()[5], "Java Jr 5");
});

test("idle help is silent, runs once and resets on the next interaction", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bot = conversation(t);
  const advance = async (ms: number) => {
    bot.advance(ms);
    t.mock.timers.tick(ms);
    await new Promise<void>(done => setImmediate(done));
  };
  await bot.command("/vagas");
  await advance(240000);
  await bot.tap(bot.lastButton());
  await advance(299999);
  assert.equal(bot.sent.length, 11);
  await bot.command("/perfil", 99);
  await advance(1);
  const help = bot.sent.at(-1);
  assert.match(help!.text, /Comandos disponíveis/);
  assert.equal(help!.disable_notification, true);
  await advance(600000);
  assert.equal(bot.sent.length, 12);
  await bot.command("/perfil");
  await bot.command("/ajuda");
  assert.equal(bot.sent.at(-1)!.text, help!.text);
  assert.equal(bot.sent.at(-1)!.disable_notification, undefined);
  await advance(600000);
  assert.equal(bot.sent.length, 14);
});
