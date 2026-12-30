import assert from "node:assert/strict";
import { test } from "node:test";
import { cityOf, collect, modeOf } from "../src/sources/common.ts";
import { findListings, readPosting } from "../src/sources/portals.ts";
import { matchJob } from "../src/matcher.ts";

const origin = "https://example.org";
const listing = { id: "19", url: origin + "/Detail/19", mode: "onsite" as const };
const posting = {
  "@type": "JobPosting",
  title: "Analista de Suporte Jr",
  description: "<p>Atendimento &amp; suporte</p><p>Sem experiência</p>",
  hiringOrganization: { name: "Example" },
  jobLocation: { address: { addressLocality: "São Paulo / SP" } },
  datePosted: "2026-12-28",
  validThrough: "2026-12-30"
};

function page(data: unknown): string {
  return '<script type="application/ld&#x2B;json">' + JSON.stringify(data) + '</script>';
}

test("finds entry-level links on Vagas and Pandapé without following external links", () => {
  const cards = [
    '<a href="/Detail/19">Analista de suporte Jr <span>Presencial</span></a>',
    '<a href="/Detail/23">Java Senior</a>',
    '<a href="https://outside.example/Detail/12">Java Jr</a>'
  ].join("");
  assert.deepEqual(findListings(cards, "infojobs", origin), [listing]);
  const link = '<a title="Estágio Java" href="/vagas/v54/estagio-java">Estágio</a>';
  assert.deepEqual(findListings(link, "vagas", origin), [
    { id: "54", url: origin + "/vagas/v54/estagio-java", mode: "unknown" }
  ]);
  assert.throws(() => findListings("<html>Unexpected</html>", "catho", origin));
  assert.deepEqual(findListings("Nenhuma vaga", "catho", origin), []);
});

test("reads structured vacancies, preserving the last application day in Brazil", () => {
  const job = readPosting(page(posting), "infojobs", listing);
  assert.ok(job);
  assert.equal(job.city, "São Paulo");
  assert.equal(job.company, "Example");
  assert.match(job.description, /Atendimento & suporte/);
  assert.equal(job.deadline, "2026-12-30T23:59:59-03:00");
  assert.equal(matchJob(job, new Date("2026-12-30T20:00:00Z"))?.profileId, "suporte");
  assert.equal(matchJob(job, new Date("2026-12-31T03:00:00Z")), null);
  const remote = page({ ...posting, jobLocationType: "TELECOMMUTE" }).replace("&#x2B;", "+");
  assert.equal(readPosting(remote, "vagas", listing)?.workMode, "remote");
});

test("skips undated ads and reports broken pages", () => {
  const html = '<link rel="canonical" href="' + listing.url + '"><h1>Java Jr</h1>';
  assert.equal(readPosting(html, "catho", listing), null);
  assert.equal(readPosting(page({ ...posting, datePosted: null }), "catho", listing), null);
  assert.throws(() => readPosting("<h1>Unavailable</h1>", "catho", listing));
  assert.throws(() => readPosting(page(posting).replace("{", "{!"), "catho", listing));
});

test("isolates broken boards and validates individual results", async () => {
  const job = readPosting(page(posting), "catho", listing);
  assert.ok(job);
  const batch = await collect([1, 2], async id => {
    if (id === 1) throw new Error("Unavailable");
    return [job, { ...job, publishedAt: "invalid" }, { ...job, url: "javascript:void(0)" }];
  }, 0);
  assert.deepEqual(batch, { jobs: [job], failures: 3 });
});

test("handles missing workplace data and separates city from state", () => {
  assert.equal(modeOf(null), "unknown");
  assert.equal(modeOf("On-site"), "onsite");
  assert.equal(modeOf("Híbrido"), "hybrid");
  assert.equal(cityOf(null), null);
  assert.equal(cityOf("Localização não informada"), null);
  assert.equal(cityOf("Campinas, São Paulo"), "Campinas");
});

test("preserves earlier Gupy results if a later query fails", async t => {
  const { fetchGupyBatch } = await import("../src/sources/gupy.ts");
  t.mock.method(globalThis, "fetch", async (url: string) => url.includes("jobName=bad")
    ? Response.json({ unexpected: true })
    : Response.json({ data: [{ id: 3, name: "Java Jr", jobUrl: "https://example.org/3",
      publishedDate: "2026-12-30" }], pagination: { total: 1, limit: 100, offset: 0 } }));
  const result = await fetchGupyBatch(["java", "bad"]);
  assert.equal(result.failures, 1);
  assert.equal(result.jobs[0].id, "3");
});
