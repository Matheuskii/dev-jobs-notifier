import assert from "node:assert/strict";
import { test } from "node:test";
import { matchJob } from "../src/matcher.ts";
import { fetchGithubJobs } from "../src/sources/github.ts";
import { fetchGupyJobs } from "../src/sources/gupy.ts";
import type { Job } from "../src/types.ts";

const now = new Date("2026-12-30T20:00:00Z");

function match(changes: Partial<Job> = {}) {
  return matchJob({
    id: "1",
    source: "gupy",
    title: "Java Júnior",
    company: null,
    url: "https://example.org/1",
    city: null,
    workMode: "remote",
    labels: [],
    description: "",
    publishedAt: "2026-12-28T12:00:00Z",
    deadline: null,
    ...changes
  }, now);
}

test("rejects both GitHub samples after mapping the issues", async t => {
  const issues = [
    {
      id: 7293982010,
      title: "[Remote] Product Engineer na JotPsych",
      html_url: "https://github.com/backend-br/vagas/issues/12512",
      created_at: "2026-12-26T16:40:57Z",
      labels: [
        { name: "PJ" },
        { name: "Sênior" },
        { name: "Remoto" },
        { name: "Contrato" },
        { name: "verificada" }
      ],
      body: "### Requirements\n\n- Senior. You've shipped production software.\n\n### Level\n\nSenior\n\n### Work model\n\nRemote\n\n### Confirmations\n\n- [x] The job is backend."
    },
    {
      id: 7038589915,
      title: "[Remoto] Co-founder Técnico Backend (Concurso - R$ 30.000 + equity) - Stealth",
      html_url: "https://github.com/backend-br/vagas/issues/12511",
      created_at: "2026-12-15T22:26:10Z",
      labels: [
        { name: "PJ" },
        { name: "Remoto" },
        { name: "Especialista" },
        { name: "Contrato" },
        { name: "verificada" }
      ],
      body: "### Descrição da vaga\n\nConcurso para co-founder técnico.\n\n### Tecnologias\n\n_No response_\n\n### Nível\n\nEspecialista"
    }
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json(issues));
  const jobs = await fetchGithubJobs();
  assert.equal(jobs.length, 2);
  for (const job of jobs) assert.equal(matchJob(job, now), null, job.title);
});

test("rejects both Gupy samples after mapping the listings", async t => {
  const page = {
    data: [
      {
        id: 13086854,
        name: "Pessoa Engenheira: Backend (Java) e Arquitetura",
        description: "Ser a referência técnica da squad. Java moderno, Spring Boot, Flyway, GitHub Actions.",
        careerPageName: "Viceri SEIDOR",
        publishedDate: "2026-12-30T17:57:23.915Z",
        applicationDeadline: "2027-02-28T00:00:00.000Z",
        workplaceType: "remote",
        city: "",
        jobUrl: "https://viceri-vagas.gupy.io/job/eyJqb2JJZCI6MTMwODY4NTQsInNvdXJjZSI6Imd1cHlfcG9ydGFsIn0=?jobBoardSource=gupy_portal"
      },
      {
        id: 13083698,
        name: "Desarrollador Full Stack Senior – Java Spring Boot / React Native",
        description: "Dominio de Java 17 y Spring Boot. APIs REST, JUnit y Mockito.",
        careerPageName: "Stefanini Latam",
        publishedDate: "2026-12-29T20:23:16.355Z",
        applicationDeadline: "2027-02-27T00:00:00.000Z",
        workplaceType: "hybrid",
        city: "Lima",
        jobUrl: "https://stefaninilatam.gupy.io/job/eyJqb2JJZCI6MTMwODM2OTgsInNvdXJjZSI6Imd1cHlfcG9ydGFsIn0=?jobBoardSource=gupy_portal"
      }
    ],
    pagination: {
      total: 86,
      limit: 2,
      offset: 0
    }
  };
  const offsets: number[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const offset = Number(new URL(url).searchParams.get("offset"));
    offsets.push(offset);
    if (offset === 0) return Response.json(page);
    return Response.json({ data: [], pagination: { ...page.pagination, offset } });
  });
  const jobs = await fetchGupyJobs(["java"]);
  assert.deepEqual(offsets, [0, 2]);
  assert.equal(jobs.length, 2);
  for (const job of jobs) assert.equal(matchJob(job, now), null, job.title);
});

test("matches whole words and ignores accents and case", () => {
  assert.equal(match({ title: "JavaScript Júnior" }), null);
  assert.equal(match({ title: "ESTÁGIO em Suporte Técnico" })?.profileId, "suporte");
  assert.equal(match({ title: "JAVA JUNIOR" })?.profileId, "backend");
});

test("requires an entry level and accepts mixed seniority in the title", () => {
  assert.equal(match({ title: "Java", description: "Estágio" }), null);
  assert.equal(match({ title: "Java Júnior/Pleno" })?.score, 75);
  assert.equal(match({ source: "github", title: "Java Sênior", labels: ["Jr"] }), null);
});

test("uses GitHub labels for level and area but ignores the body for both", () => {
  const job = { source: "github", title: "Dev", description: "Java Jr" } as const;
  assert.equal(match(job), null);
  assert.equal(match({ ...job, labels: ["Jr"] }), null);
  assert.equal(match({ ...job, labels: ["Jr", "Java"] })?.profileId, "backend");
});

test("checks the city for hybrid and onsite roles", () => {
  assert.equal(match({ workMode: "onsite", city: "Campinas" }), null);
  assert.equal(match({ workMode: "hybrid", city: "São Paulo do Sul" }), null);
  assert.equal(match({ workMode: "hybrid", city: "Carapicuiba" })?.score, 75);
  assert.equal(match({ source: "github", workMode: "onsite" }), null);
  assert.equal(match({ workMode: "unknown", city: "Lima" })?.score, 65);
  assert.equal(match({ workMode: "remote", city: "Lima" })?.score, 75);
});

test("accepts a listing exactly 30 days old and rejects expired listings", () => {
  assert.ok(match({ publishedAt: "2026-11-30T20:00:00Z" }));
  assert.equal(match({ publishedAt: "2026-11-30T19:59:59Z" }), null);
  assert.equal(match({ deadline: "2026-12-30T19:59:59Z" }), null);
});

test("recognizes REST API aliases once and ignores unrelated uses of rest", () => {
  for (const description of ["API REST", "APIs REST", "REST API", "API REST e REST API"]) {
    assert.deepEqual(match({ description })?.matchedSkills, ["java", "api rest"]);
  }
  assert.deepEqual(match({ description: "the rest of us" })?.matchedSkills, ["java"]);
});

test("caps skills at 30 points and selects the best profile with stable ties", () => {
  assert.equal(match({ description: "git sql mysql docker junit jwt" })?.score, 100);
  const title = "Aprendiz Java";
  assert.equal(match({ title, description: "Excel" })?.profileId, "backend");
  assert.equal(match({ title, description: "Excel e Power BI" })?.profileId, "aprendiz");
});

test("rejects listings explicitly restricted to applicants with disabilities", () => {
  for (const title of [
    "Desenvolvedor Java Júnior - Trainee (Exclusiva PcD)",
    "Java Jr — EXCLUSIVO PCD",
    "Java Júnior | Apenas para P.C.D.",
    "Estágio em suporte técnico - PcD exclusivo",
    "Jovem Aprendiz - Exclusivo para pessoas com deficiência"
  ]) {
    assert.equal(match({ title }), null, title);
  }
  assert.equal(match({ source: "github", labels: ["Somente PcDs"] }), null);
  assert.equal(match({
    description: "Vaga destinada exclusivamente a <b>pessoas com deficiência</b>."
  }), null);
  assert.equal(match({ description: "Oportunidade reservada para candidatos PcD." }), null);
});

test("keeps open listings that welcome applicants with disabilities", () => {
  for (const description of [
    "Nossas vagas estão e sempre estarão abertas para pessoas com deficiência (PCDs).",
    "Esta vaga também aceita PcD.",
    "Esta não é uma vaga exclusiva para pessoas com deficiência.",
    "Vaga não exclusiva PcD.",
    "Benefício exclusivo para colaboradores. Pessoas com deficiência são bem-vindas."
  ]) {
    assert.equal(match({ description })?.score, 75, description);
  }
  assert.ok(match({ source: "github", labels: ["PcD"] }));
});

test("rejects mandatory experience even when the role is junior", () => {
  for (const description of [
    "Obrigatório ter pelo menos 2 anos de experiência profissional com Java.",
    "Requisitos: SQL;Experiência com suporte técnico ou atendimento ao cliente;Git.",
    "Experiência prévia na função.",
    "Windows 7 como diferencial.\nExperiência com ferramentas de antivírus corporativo.",
    "Vivência em rotinas administrativas",
    "6 meses de experiência",
    "1+ years of experience with Java",
    "Experiência na função.",
    "Java Jr com experiência",
    "SQL desejável, experiência obrigatória em suporte",
    "Conhecimento em file serverExperiência com ferramentas de&nbsp;antivírus corporativo",
    "Diferenciais:\nExperiência com Linux\nRequisitos obrigatórios:\nExperiência em suporte",
    "Experiência desejável em SQL. Experiência obrigatória com Java."
  ]) assert.equal(match({ description }), null, description);
  assert.equal(match({ title: "Java Jr - Afirmativa para pessoas com deficiência" }), null);
});

test("keeps first jobs and optional experience", () => {
  for (const description of [
    "Não é preciso ter experiência anterior.",
    "Não é necessária experiência profissional.",
    "Sem experiência prévia",
    "Não há exigência de experiência anterior.",
    "Experiência prévia não é obrigatória.",
    "Requisitos desejáveis:\nExperiência em atendimento",
    "Experiência&nbsp;com Java é desejável.",
    "Não é necessária <b>experiência</b> com SQL.",
    "Experiência em atendimento será um diferencial.",
    "Desejável experiência com SQL.",
    "Diferenciais:\nExperiência com Java",
    "Você vai adquirir experiência com atendimento.",
    "Após o período de experiência, trabalho híbrido.",
    "Melhorar a experiência do cliente."
  ]) assert.ok(match({ description }), description);
});

test("keeps daytime support and administrative roles and rejects incompatible listings", () => {
  for (const title of ["Aprendiz de Reposição", "Jovem Aprendiz – Eventos", "Java Jr Freelancer",
    "Banco de talentos | Estágio Java", "Assistente de suporte TI - Pessoa com Deficiência",
    "Assistente de TI Sênior", "Jovem Aprendiz Operacional"]) {
    assert.equal(match({ title }), null, title);
  }
  for (const description of ["Horário das 14h às 23h", "Turno noturno", "Escala das 08:00hs as 20:00hs",
    "Ensino superior completo em TI", "Mínimo de 2 anos atuando no suporte"]) {
    assert.equal(match({ description }), null, description);
  }
  assert.ok(match({ title: "Auxiliar de TI", description: "Será um diferencialExperiência anterior em suporte" }));
  assert.ok(match({ title: "Jovem aprendiz de escritório" }));
  assert.ok(match({ title: "Analista de suporte N1", description: "Das 8h às 17h ou 15h às 23h" }));
  assert.ok(match({ title: "Estágio de Desenvolvimento de Sistemas", description: "Conhecimento básico em ASP.NET" }));
  assert.equal(match({ deadline: "invalid" }), null);
  assert.equal(match({ publishedAt: "2027-01-01T00:00:00Z" }), null);
});
