import { selectOpen } from "./availability.ts";
import { rank, recordVote, signalFor } from "./advisor.ts";
import { loadPreferences, savePreferences } from "./preferences.ts";
import { randomUUID } from "node:crypto";
import type { Buttons } from "./telegram.ts";
import type { Match } from "./types.ts";
import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig, MAX_AGE_DAYS } from "./config.ts";
import { searchJobs } from "./notifier.ts";
import { acceptedCities } from "./profiles.ts";
import { escapeHtml, formatMessage, sendMessage } from "./telegram.ts";

type Config = ReturnType<typeof loadConfig>;

export interface Update {
  callback_query?: { id: string; data?: string; from: { id: number }; message?: { chat: { id: number } } };
  update_id: number;
  message?: { chat: { id: number }; date: number; text?: string };
}

interface UpdatesResponse {
  ok: boolean;
  result?: Update[];
  error_code?: number;
  parameters?: { retry_after?: number };
}

async function getUpdates(token: string, offset: number): Promise<Update[]> {
  let response: Response;
  let data: UpdatesResponse;
  try {
    response = await fetch("https://api.telegram.org/bot" + token + "/getUpdates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offset, timeout: 30, allowed_updates: ["message", "callback_query"] }),
      signal: AbortSignal.timeout(40_000)
    });
    data = await response.json() as UpdatesResponse;
  } catch {
    // A mensagem original de rede pode conter o token na URL.
    console.error("Falha ao consultar o Telegram. Nova tentativa em 3 segundos.");
    await sleep(3000);
    return [];
  }

  if (response.ok && data?.ok === true && Array.isArray(data.result)) return data.result;

  const status = data?.error_code ?? response.status;
  if (status === 401 || status === 404) {
    throw new Error("O Telegram recusou o acesso. Confira TELEGRAM_BOT_TOKEN.");
  }
  if (status === 409) {
    throw new Error("Conflito no Telegram. Confira se outro bot ou webhook está ativo.");
  }

  const delay = data?.parameters?.retry_after;
  const seconds = status === 429 && delay && delay > 0 ? delay : 3;
  console.error("Consulta ao Telegram indisponível. Nova tentativa em " + seconds + " s.");
  await sleep(seconds * 1000);
  return [];
}

function searchLink(label: string, query: string): string {
  const url = "https://www.google.com/search?q=" + encodeURIComponent(query);
  return '<a href="' + url + '">' + escapeHtml(label) + '</a>';
}

function information(command: string): string {
  if (command === "/perfil") {
    return [
      "<b>Seu perfil profissional</b>",
      "Primeira oportunidade · formação técnica em Desenvolvimento de Sistemas",
      "",
      "• Backend Java e desenvolvimento de sistemas",
      "• Suporte de TI, help desk e redes",
      "• Jovem aprendiz em administração ou tecnologia",
      "",
      "<b>Disponibilidade</b>",
      "Manhã e tarde · remoto ou " + escapeHtml(acceptedCities.join(", ")),
      "",
      "Vagas dos últimos " + MAX_AGE_DAYS + " dias. Experiência opcional é aceita. " +
        "A busca descarta exigências de experiência identificadas, bancos de talentos e vagas exclusivas para PcD.",
      "Confira os requisitos de matrícula nos estágios."
    ].join("\n");
  }
  return [
    "<b>Comandos disponíveis</b>",
    "/vagas — Buscar oportunidades",
    "/perfil — Ver seu perfil profissional",
    "/ajuda — Consultar os comandos",
    "",
    "São cinco vagas por página. Use 👍 e 👎 para ajustar a ordem das próximas buscas.",
    "O bot cruza páginas de carreira e notícias com os anúncios das empresas.",
    "",
    "<b>Busca manual sem os filtros do bot</b>",
    '<a href="https://www.infojobs.com.br/">InfoJobs</a> · <a href="https://www.catho.com.br/vagas/">Catho</a>',
    "Google · " + [
      searchLink("Backend Java", 'vagas "Java" (júnior OR estágio OR trainee) ("São Paulo" OR remoto)'),
      searchLink("Suporte", 'vagas "suporte técnico" (júnior OR estágio) (Osasco OR Barueri OR "São Paulo")'),
      searchLink("Aprendiz", 'vagas "jovem aprendiz" administrativo (Osasco OR Barueri OR Carapicuíba)')
    ].join(" · ")
  ].join("\n");
}

const cacheTime = 5 * 60_000;
type Search = () => Promise<{ matches: Match[]; failed: boolean }>;

export function createHandler(config: Config, search: Search = () => searchJobs(config.githubToken, new Date(), 25_000)) {
  const preferences = loadPreferences();
  let nextSend = 0;
  let pending = Promise.resolve();
  let page: { items: Match[]; expires: number; cursor: number; button: string; partial: boolean } | undefined;
  const nextCommand = new Map<string, number>();
  const handled = new Set<number>();

  async function send(text: string, buttons?: Buttons) {
    const wait = nextSend - Date.now();
    if (wait > 0) await sleep(wait);
    await sendMessage(config.botToken, config.chatId, text, buttons);
    nextSend = Date.now() + 1100;
  }

  async function sendPage() {
    if (!page) return;
    const { selected: batch, cursor } = await selectOpen(page.items, page.cursor, 5, new Date());
    if (!batch.length) {
      await send(page.partial
        ? "Busca incompleta. Tente novamente mais tarde."
        : "Nenhuma vaga corresponde aos perfis agora.");
      return;
    }
    for (const [index, match] of batch.entries()) {
      const last = index === batch.length - 1;
      const more = last && cursor < page.items.length ? "more:" + randomUUID() : undefined;
      const warning = page.partial && index === 0 ? "Busca parcial. Algumas fontes falharam.\n\n" : "";
      await send(warning + formatMessage(match), { url: match.job.url, more, signal: signalFor(match) });
      if (last) page.cursor = cursor;
      page.button = more ?? "";
    }
  }

  async function processUpdate(update: Update) {
    const callback = update.callback_query;
    if (callback) {
      const votes = await preferences;
      const voted = recordVote(votes, callback.data ?? "");
      const valid = page && page.expires > Date.now() && page.button && callback.data === page.button;
      try {
        await fetch("https://api.telegram.org/bot" + config.botToken + "/answerCallbackQuery", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ callback_query_id: callback.id,
            text: voted ? "Preferência registrada para a próxima busca." : valid ? "Carregando vagas…" : "Página indisponível. Use /vagas." }),
          signal: AbortSignal.timeout(4000)
        });
      } catch {
        console.error("Falha ao confirmar o toque no botão.");
      }
      if (voted) { await savePreferences(votes); return; }
      if (valid && page) {
        page.button = "";
        await sendPage();
      }
      return;
    }

    const message = update.message!;
    const command = message.text!.trim();
    if (message.date * 1000 < (nextCommand.get(command) ?? 0)) return;
    const started = Date.now();
    try {
      if (command !== "/vagas") return await send(information(command));
      if (!page || page.expires <= started) {
        await send("calma parsa 2 seconds");
        const { matches, failed } = await search();
        page = {
          items: matches, cursor: 0, button: "", partial: failed,
          expires: Date.now() + (failed ? 30_000 : cacheTime)
        };
      } else {
        page.cursor = 0;
        page.button = "";
      }
      page.items = rank(page.items, await preferences);
      await sendPage();
    } finally {
      const cooldown = command === "/vagas" ? 15_000 : 3000;
      nextCommand.set(command, Math.max(started + cooldown, Date.now()));
    }
  }

  // O webhook pode reenviar a mesma atualização ou entregar duas ao mesmo tempo.
  return (update: Update): Promise<void> => {
    if (!Number.isSafeInteger(update?.update_id) || handled.has(update.update_id)) return Promise.resolve();
    const callback = update.callback_query;
    const message = update.message;
    if (callback) {
      if (String(callback.from?.id) !== config.chatId ||
          String(callback.message?.chat?.id) !== config.chatId ||
          typeof callback.data !== "string" || !/^(more:|vote:)/.test(callback.data)) return Promise.resolve();
    } else if (String(message?.chat?.id) !== config.chatId || !Number.isFinite(message?.date) ||
        typeof message?.text !== "string" || !["/ajuda", "/perfil", "/vagas"].includes(message.text.trim())) {
      return Promise.resolve();
    }
    handled.add(update.update_id);
    if (handled.size > 512) handled.delete(handled.values().next().value!);
    pending = pending.then(() => processUpdate(update)).catch(() => {
      console.error("Não foi possível responder ao comando. O bot continuará em execução.");
    });
    return pending;
  };
}

export async function runBot(config: Config): Promise<void> {
  const handle = createHandler(config);
  let offset = 0;
  console.log("Bot em execução. Use Ctrl+C para encerrar.");
  while (true) {
    const updates = await getUpdates(config.botToken, offset);
    for (const update of updates) {
      if (update.update_id < offset) continue;
      offset = update.update_id + 1;
      await handle(update);
    }
  }
}

if (import.meta.main) {
  try {
    await runBot(loadConfig(false));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Falha ao iniciar o bot.");
    process.exitCode = 1;
  }
}
