import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";
import { assess, rank, recordVote, signalFor, type Votes } from "../src/advisor.ts";
import { command } from "../src/preferences.ts";
import { digest, keyboard, formatMessage } from "../src/telegram.ts";
import { available } from "../src/availability.ts";
import { headlines, readCareerJob, relevance, target, fetchDiscovery } from "../src/sources/discovery.ts";
import type { Match } from "../src/types.ts";

const now = new Date("2026-12-30T20:00:00Z");
const support: Match = {
  score: 75, resume: "Suporte de TI", matchedSkills: ["windows", "linux"], profileId: "suporte",
  job: { id: "12", source: "gupy", title: "Auxiliar de TI", company: "Quality Digital",
    city: "Osasco", workMode: "onsite", labels: [], publishedAt: "2026-12-27", deadline: null,
    description: "Sem experiência. Windows. Fornecemos notebook. 8h às 17h.",
    url: "https://qualitydigital.gupy.io/jobs/12" }
};
const card = { board: "qualitydigital", id: "12" };
const posting = { id: 12, name: "Auxiliar de TI", status: "published", publicationType: "external",
  prerequisites: "<p>Ensino médio completo</p>", addressCity: "Osasco", publishedAt: "2026-12-27",
  registerEndDate: "2027-01-02", workplaceType: "on-site" };
function page(data: object) {
  return '<script id="__NEXT_DATA__">' + JSON.stringify({ props: { pageProps: data } }) + '</script>';
}
function rss(title: string, date = "2026-12-28") {
  return "<item><title>" + title + "</title><link>https://news.google.com/rss/articles/test?oc=5</link><pubDate>" +
    date + "</pubDate></item>";
}

test("ranks first jobs and flags requirements without assuming missing details", () => {
  const m = assess(support);
  assert.ok(m.score > support.score);
  assert.match(formatMessage(m), /equipamento/);
  const other = { ...support, job: { ...support.job, city: "São Paulo", description: "CNH B. Inglês avançado. Escala 6x1. Cursando graduação." } };
  assert.equal(rank([other, support])[0].job.city, "Osasco");
  assert.match(assess(other).cautions!.join(" "), /matrícula.*CNH.*6×1.*Inglês/);
  assert.doesNotMatch(formatMessage(assess(other)), /dispensa experiência|equipamento/);
  const training = assess({ ...support, job: { ...support.job, description: "Estar cursando ou possuir formação técnica em Tecnologia da Informação." } });
  assert.doesNotMatch(training.cautions!.join(), /matrícula/);
  assert.equal(assess(m).score, m.score);
});

test("votes are opaque, bounded and reversible, with similarity affecting new jobs", () => {
  const votes: Votes = new Map();
  const signal = signalFor(support);
  const other = { ...support, job: { ...support.job, id: "13" } };
  const up = "vote:u:" + signal;
  assert.ok(Buffer.byteLength(up) <= 64);
  assert.doesNotMatch(up, /Osasco|Windows|Quality/i);
  assert.ok(recordVote(votes, up));
  assert.ok(assess(other, votes).score > assess(other).score);
  assert.ok(recordVote(votes, "vote:d:" + signal));
  assert.equal(votes.size, 1);
  assert.ok(assess(other, votes).score < assess(other).score);
  assert.equal(recordVote(votes, "vote:u:bad"), false);
  assert.equal(keyboard({ signal })?.inline_keyboard.length, 1);
  assert.match(digest([support], true), /Consulta parcial/);
});

test("reads fragmented Key Value responses on loopback", async t => {
  const server = createServer(socket => socket.once("data", () => {
    socket.write("$5\r\nhe");
    setImmediate(() => socket.end("llo\r\n"));
  }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const info = server.address();
  assert.ok(info && typeof info !== "string");
  assert.equal(await command("127.0.0.1", ["GET", "key"], info.port), "hello");
});

test("discovery limits results to recent recruitment news and trusted application pages", () => {
  const good = "Quality Digital abre vagas para jovem aprendiz em Osasco";
  const bad = "Lei pode reduzir vagas de jovem aprendiz";
  assert.ok(relevance(good) > relevance(bad));
  const articles = headlines(rss(good) + rss(good) + rss(bad) + rss(good + " ontem", "2026-11-20"), now);
  assert.deepEqual(articles.map(a => a.headline), [good]);
  assert.deepEqual(target(support.job.url), card);
  for (const url of ["http://a.gupy.io/jobs/1", "https://a.gupy.io.attacker.example/jobs/2",
    "https://127.0.0.1/jobs/12", "https://a.gupy.io:444/jobs/1", "https://a.gupy.io/apply"]) {
    assert.equal(target(url), null);
  }
  assert.equal(readCareerJob(page({ job: posting }), card)?.id, "12");
  for (const change of [{ id: 1 }, { status: "closed" }, { isInternalMobility: true }]) {
    assert.equal(readCareerJob(page({ job: { ...posting, ...change } }), card), null);
  }
});

test("a news story only leads to a verified public listing when company and role match", async t => {
  const title = "Quality Digital abre vagas para jovem aprendiz em Osasco";
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.startsWith("https://news.google.com")) return new Response("<channel>" + rss(title) + "</channel>");
    if (url === "https://api.tavily.com/search") return Response.json({ results: [{ url: "https://invalid.example" }] });
    if (url === support.job.url) return new Response(page({ job: { ...posting, name: "Aprendiz administrativo" } }));
    if (url === "https://qualitydigital.gupy.io/") return new Response(page({ jobs: [{ id: 12, title: "Aprendiz administrativo" }] }));
    return new Response(page({ jobs: [] }));
  });
  const result = await fetchDiscovery(now);
  assert.equal(result.jobs.length, 1);
  assert.equal(result.jobs[0].url, support.job.url);
  assert.equal(result.jobs[0].news?.headline, title);
  const changed = readCareerJob(page({ job: posting }), { ...card, news: result.jobs[0].news });
  assert.equal(changed?.news, undefined);
});

test("checks a live status before recommendation and does not follow untrusted redirects", async t => {
  const responses = [new Response("", { status: 410 }), new Response(page({ job: { ...posting, status: "closed" } })),
    new Response(page({ job: posting })), new Response("", { status: 503 })];
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    assert.equal(options.redirect, "manual");
    return responses.shift();
  });
  assert.equal(await available(support, now), null);
  assert.equal(await available(support, now), null);
  assert.ok((await available(support, now))?.job.verified);
  assert.match((await available(support, now))!.cautions!.join(), /confirmar/);
  assert.equal(await available({ ...support, job: { ...support.job, url: "https://evil.example/" } }, now), null);
});
