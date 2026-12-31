import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { alreadySent, markSent, jobKey, loadSeen, refreshSeen, saveSeen, uniqueJobs } from "../src/storage.ts";
import { sources, type Job, type SeenState } from "../src/types.ts";

const now = new Date("2026-12-30T20:00:00Z");
const job: Job = {
  id: "42",
  source: "gupy",
  title: "Java Jr",
  company: null,
  url: "https://example.org/42",
  city: null,
  workMode: "remote",
  labels: [],
  description: "",
  publishedAt: now.toISOString(),
  deadline: null
};

async function temporaryHistory(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "dev-jobs-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, path: join(dir, "seen.json") };
}

test("deduplicates by source and ID across different queries", () => {
  const jobs = uniqueJobs([job, { ...job }, { ...job, source: "github" }]);
  assert.deepEqual(jobs.map(jobKey), ["gupy:42", "github:42"]);
});

test("refreshes known listings without registering new ones", () => {
  const state: SeenState = { version: 1, jobs: { "gupy:42": "2026-12-29" } };
  assert.ok(refreshSeen(state, [job, { ...job, id: "43", url: "https://example.org/43" }], now));
  assert.equal(state.jobs["gupy:42"], "2026-12-30");
  assert.equal(state.jobs["gupy:43"], undefined);
  assert.equal(refreshSeen(state, [job], now), false);
});

test("expires unseen entries at 90 days but keeps entries from 89 days ago", () => {
  const state: SeenState = {
    version: 1,
    jobs: { "github:1": "2026-09-30", "gupy:2": "2026-10-01", "gupy:3": "2026-10-02" }
  };
  assert.ok(refreshSeen(state, [], now));
  assert.deepEqual(state.jobs, { "gupy:3": "2026-10-02" });
});

test("starts empty and replaces history without leaving temporary files", async t => {
  const { dir, path } = await temporaryHistory(t);
  const state = await loadSeen(path);
  assert.deepEqual(state, { version: 1, jobs: {} });
  await saveSeen(state, path);
  state.lastDelivery = "2026-12-30T12";
  for (const source of sources) state.jobs[jobKey({ ...job, source })] = "2026-12-30";
  await saveSeen(state, path);
  assert.deepEqual(await loadSeen(path), state);
  assert.deepEqual(await readdir(dir), ["seen.json"]);
});

test("rejects malformed history without overwriting its contents", async t => {
  const { path } = await temporaryHistory(t);
  for (const raw of [
    "{",
    '{"version":1,"jobs":{"unknown:1":"2026-12-30"}}',
    '{"version":1,"jobs":[]}',
    '{"version":2,"jobs":{}}',
    '{"version":1,"jobs":{"gupy:42":"2026-02-30"}}'
  ]) {
    await writeFile(path, raw);
    await assert.rejects(loadSeen(path), /Histórico inválido/);
    assert.equal(await readFile(path, "utf8"), raw);
  }
});

test("recognizes syndicated vacancies but preserves different schedules and places", async t => {
  const { path } = await temporaryHistory(t);
  const state = await loadSeen(path);
  const original = { ...job, company: "Empresa", city: "Osasco",
    description: "Atendimento a usuários e suporte técnico. ".repeat(4) + "Das 8h às 17h" };
  markSent(state, original, now);
  await saveSeen(state, path);
  const saved = await loadSeen(path);
  const copy = { ...original, source: "lever" as const, id: "123", url: "https://example.com/jobs/123" };
  assert.ok(alreadySent(saved, copy));
  assert.ok(alreadySent(saved, { ...copy, company: null, url: job.url + "?utm_source=news" }));
  assert.ok(!alreadySent(saved, { ...copy, city: "Barueri" }));
  assert.ok(!alreadySent(saved, { ...copy, description: original.description.replace("17h", "16h") }));
});

test("groups delayed attempts with the same notification and keeps a single morning digest", async () => {
  const { notificationRound } = await import("../src/notifier.ts");
  const round = (time: string) => notificationRound(new Date("2026-12-31T" + time + ":00Z"));
  assert.equal(round("00:10").id, "2026-12-30T21");
  assert.deepEqual(round("12:17"), { id: "2026-12-31T12", summary: true });
  assert.deepEqual(round("12:47"), round("12:17"));
  assert.deepEqual(round("15:16"), round("12:17"));
  assert.equal(round("15:17").summary, false);
});
