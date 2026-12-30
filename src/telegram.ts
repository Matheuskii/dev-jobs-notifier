import { setTimeout as sleep } from "node:timers/promises";
import type { Match } from "./types.ts";

const modes = {
  remote: "Remoto",
  hybrid: "Híbrido",
  onsite: "Presencial",
  unknown: "Modalidade não informada"
};

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function formatMessage(match: Match): string {
  const { job, resume, score, matchedSkills } = match;
  const location = [modes[job.workMode], job.city].filter(Boolean).join(" · ");
  const lines = ["<b>" + escapeHtml(job.title) + "</b>"];
  if (job.company) lines.push(escapeHtml(job.company));
  lines.push(
    escapeHtml(location),
    "Pontuação: " + score + "/100",
    "Habilidades: " + escapeHtml(matchedSkills.join(", ") || "Nenhuma identificada"),
    "Currículo sugerido: " + escapeHtml(resume),
    escapeHtml(job.url)
  );
  return lines.join("\n");
}

interface TelegramResponse {
  ok: boolean;
  error_code?: number;
  parameters?: { retry_after?: number };
}

export async function sendMessage(token: string, chatId: string, text: string): Promise<void> {
  while (true) {
    let response: Response;
    let result: TelegramResponse;
    try {
      response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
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
        typeof delay === "number" && Number.isInteger(delay) && delay > 0) {
      await sleep(delay * 1000);
      continue;
    }
    throw new Error("Telegram não confirmou o envio. HTTP " + response.status);
  }
}
