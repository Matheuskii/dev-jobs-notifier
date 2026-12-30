import { setTimeout as sleep } from "node:timers/promises";
import { clip, describe } from "./description.ts";
import type { Match, Source } from "./types.ts";

const modes = {
  remote: "Remoto",
  hybrid: "Híbrido",
  onsite: "Presencial",
  unknown: "Modalidade não informada"
};

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const skillNames: Record<string, string> = {
  "java": "Java", "spring boot": "Spring Boot", "sql": "SQL", "postgresql": "PostgreSQL",
  "manutencao": "Manutenção", "windows": "Windows", "pacote office": "Pacote Office",
  "excel": "Excel", "power bi": "Power BI", "aws": "AWS", "git": "Git", "api rest": "API REST"
};

const sourceNames: Record<Source, string> = {
  github: "GitHub", gupy: "Gupy", vagas: "Vagas.com", infojobs: "InfoJobs",
  catho: "Catho", smartrecruiters: "SmartRecruiters", greenhouse: "Greenhouse",
  lever: "Lever", ashby: "Ashby"
};

function dateLabel(date: string) {
  const [year, month, day] = date.slice(0, 10).split("-");
  return [day, month, year].join("/");
}

export function formatMessage({ job, resume, score, matchedSkills, reasons, cautions }: Match): string {
  const info = describe(job.description);
  const location = [modes[job.workMode], job.city].filter(Boolean).join(" · ");
  const lines = ["<b>" + escapeHtml(clip(job.title, 155)) + "</b>"];
  if (job.company && !/^https?:/i.test(job.company)) lines.push(escapeHtml(clip(job.company, 90)));
  lines.push(escapeHtml(clip(location, 100)));
  if (info.schedule) lines.push("🕒 " + escapeHtml(info.schedule));
  if (info.salary) lines.push("💰 " + escapeHtml(clip(info.salary, 85)));
  if (reasons?.length) lines.push("", "<b>Por que combina</b>", escapeHtml(clip(reasons.join(" · "), 210)));
  if (cautions?.length) lines.push("", "<b>Confira antes de se candidatar</b>", escapeHtml(clip(cautions.join(" · "), 235)));
  if (job.news) {
    lines.push("", '<a href="' + escapeHtml(job.news.url) + '">Notícia relacionada</a> · ' +
      dateLabel(job.news.date) + " · " + escapeHtml(clip(job.news.headline, 100)));
  }
  const details = [
    [info.duties ? "Atividades" : "Descrição", info.duties || "Consulte o anúncio original."],
    ["Requisitos", info.requirements],
    ["Benefícios", info.benefits]
  ];
  for (const [label, text] of details) {
    if (text) lines.push("", "<b>" + label + "</b>", escapeHtml(text));
  }
  lines.push("", "<b>Currículo sugerido</b> · " + escapeHtml(resume),
    "Compatibilidade · " + score + "/100");
  const skills = matchedSkills.map(skill => skillNames[skill] ?? skill[0].toUpperCase() + skill.slice(1));
  if (skills.length) lines.push(escapeHtml(clip(skills.join(" · "), 175)));
  if (job.verified) lines.push("Anúncio conferido na página da empresa");
  const deadline = job.deadline ? " · até " + dateLabel(job.deadline) : "";
  lines.push(sourceNames[job.source] + " · publicada em " + dateLabel(job.publishedAt) + deadline);
  return lines.join("\n");
}

export function digest(items: Match[], partial: boolean): string {
  const lines = ["<b>Resumo diário · vagas de entrada</b>"];
  if (partial) lines.push("Consulta parcial. Algumas fontes não responderam.");
  if (!items.length) lines.push("Sem novas vagas compatíveis nesta rodada.");
  for (const { job, score, cautions } of items) {
    const link = escapeHtml(job.url).replaceAll('"', "&quot;");
    lines.push("", '<a href="' + link + '">' + escapeHtml(clip(job.title, 95)) + "</a>",
      escapeHtml(clip([job.company, job.city, modes[job.workMode], score + "/100"].filter(Boolean).join(" · "), 135)));
    if (cautions?.length) lines.push(escapeHtml(clip(cautions.join(" · "), 90)));
  }
  lines.push("", "Use /vagas para comparar as oportunidades.");
  return lines.join("\n");
}

export interface Buttons {
  url?: string;
  more?: string;
  signal?: string;
}

export function keyboard({ url, more, signal }: Buttons) {
  const rows = [];
  if (url && url.length <= 2048 && URL.canParse(url) && /^https?:\/\//i.test(url)) {
    rows.push([{ text: "Ver vaga e se candidatar ↗", url }]);
  }
  if (more) rows.push([{ text: "Ver mais vagas", callback_data: more }]);
  if (signal) rows.push([
    { text: "👍 Gostei", callback_data: "vote:u:" + signal },
    { text: "👎 Não é pra mim", callback_data: "vote:d:" + signal }
  ]);
  return rows.length ? { inline_keyboard: rows } : undefined;
}

interface TelegramResponse {
  ok: boolean;
  error_code?: number;
  parameters?: { retry_after?: number };
}

export async function sendMessage(token: string, chatId: string, text: string, buttons: Buttons = {}, silent = false): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    let result: TelegramResponse;
    try {
      response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId, text, parse_mode: "HTML", reply_markup: keyboard(buttons),
          disable_notification: silent || undefined,
          link_preview_options: { is_disabled: true }
        }),
        signal: AbortSignal.timeout(15_000)
      });
      result = await response.json() as TelegramResponse;
    } catch {
      // Erros de rede podem incluir a URL com o token.
      throw new Error("Não foi possível confirmar o envio pelo Telegram.");
    }

    if (response.ok && result?.ok === true) return;
    const delay = result?.parameters?.retry_after;
    if ((response.status === 429 || result?.error_code === 429) &&
        attempt < 2 && typeof delay === "number" && Number.isInteger(delay) && delay > 0) {
      await sleep(delay * 1000);
      continue;
    }
    throw new Error("Telegram não confirmou o envio. HTTP " + response.status);
  }
}
