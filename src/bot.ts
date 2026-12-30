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
  callback_query?: {
    id: string; data?: string; from: { id: number };
    message?: {
      chat: { id: number };
      reply_markup?: { inline_keyboard: { callback_data?: string }[][] };
    };
  };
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
const idleTime = 5 * 60_000;
type Search = () => Promise<{ matches: Match[]; failed: boolean }>;
type Callback = NonNullable<Update["callback_query"]>;
type Page = { items: Match[]; fetched: number; cursor: number; button: string; partial: boolean };

const jobId = (match: Match) => signalFor(match).split(":")[0];

// A posição e a última vaga permitem retomar a consulta mesmo depois de reiniciar.
function continuation(callback: Callback) {
  const data = callback.data ?? "";
  const match = /^more:(\d{1,6}):([a-f0-9]{14}):[a-f0-9]{12}$/.exec(data);
  if (match) return { cursor: Number(match[1]), anchor: match[2] };
  if (!/^more:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data)) return;
  // Os botões antigos trazem o identificador da vaga apenas na linha de votos.
  const buttons = callback.message?.reply_markup?.inline_keyboard?.flat();
  const vote = buttons?.find(b => b.callback_data?.startsWith("vote:u:"));
  return { cursor: 5, anchor: vote?.callback_data?.split(":")[2] };
}

async function answer(token: string, callback: Callback, text: string) {
  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/answerCallbackQuery", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callback_query_id: callback.id, text }),
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok || !(await response.json()).ok) console.warn("Toque não confirmado. HTTP " + response.status);
  } catch {
    console.warn("Falha ao confirmar o toque no botão.");
  }
}

export function createHandler(config: Config, search: Search = () => searchJobs(config.githubToken, new Date(), 25_000)) {
  const preferences = loadPreferences();
  let nextSend = 0;
  let pending = Promise.resolve();
  let page: Page | undefined;
  const nextCommand = new Map<string, number>();
  const handled = new Set<number>();
  const used = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let activity = 0;
  let helpDue = false;

  async function send(text: string, buttons?: Buttons, silent = false) {
    const wait = nextSend - Date.now();
    if (wait > 0) await sleep(wait);
    await sendMessage(config.botToken, config.chatId, text, buttons, silent);
    nextSend = Date.now() + 1100;
  }

  function scheduleHelp(turn: number) {
    if (!helpDue || turn !== activity) return;
    timer = setTimeout(() => {
      if (turn !== activity) return;
      helpDue = false;
      pending = pending.then(() => send(information("/ajuda"), undefined, true))
        .catch(() => console.error("Falha ao enviar ajuda após inatividade."));
    }, idleTime);
    timer.unref();
  }

  async function refresh(): Promise<Page> {
    const { matches, failed } = await search();
    return { items: rank(matches, await preferences), cursor: 0, button: "", partial: failed, fetched: Date.now() };
  }

  async function sendPage(current: Page, moreRequested = false) {
    const { selected: batch, cursor } = await selectOpen(current.items, current.cursor, 5, new Date());
    if (!batch.length) {
      if (current.partial) {
        current.fetched = 0;
        await send(moreRequested
          ? "Busca incompleta. Toque em Ver mais vagas para tentar de novo."
          : "Busca incompleta. Tente novamente mais tarde.");
        return false;
      }
      await send(moreRequested ? "Você chegou ao fim das vagas disponíveis. Use /vagas para atualizar."
        : "Nenhuma vaga corresponde aos perfis agora.");
      return true;
    }
    for (const [index, match] of batch.entries()) {
      const last = index === batch.length - 1;
      const more = last && cursor < current.items.length
        ? "more:" + cursor + ":" + jobId(match) + ":" + randomUUID().slice(-12) : undefined;
      const warning = current.partial && index === 0 ? "Busca parcial. Algumas fontes falharam.\n\n" : "";
      await send(warning + formatMessage(match), { url: match.job.url, more, signal: signalFor(match) });
      current.cursor = current.items.findIndex(item => item.job.source === match.job.source && item.job.id === match.job.id) + 1;
      if (last) {
        current.cursor = cursor;
        current.button = more ?? "";
      }
    }
    return true;
  }

  async function resume(callback: Callback) {
    const position = continuation(callback);
    const data = callback.data!;
    if (!position || used.has(data)) return;
    let current = page;
    const same = current?.button === data;
    if (!current || Date.now() - current.fetched >= cacheTime) {
      await send("Atualizando as vagas para continuar de onde você parou…");
      current = await refresh();
      if (same && page) {
        const seen = new Set(page.items.slice(0, page.cursor).map(jobId));
        const previous = current.items.filter(item => seen.has(jobId(item)));
        current.items = [...previous, ...current.items.filter(item => !seen.has(jobId(item)))];
        current.cursor = previous.length;
      }
    }
    if (!same) {
      const index = current.items.findIndex(item => jobId(item) === position.anchor);
      current = { ...current, cursor: index < 0 ? position.cursor : index + 1 };
    }
    current.button = data;
    page = current;
    if (await sendPage(current, true)) {
      used.add(data);
      if (used.size > 256) used.delete(used.values().next().value!);
    }
  }

  async function processUpdate(update: Update) {
    const callback = update.callback_query;
    if (callback) {
      if (callback.data?.startsWith("vote:")) {
        const votes = await preferences;
        if (recordVote(votes, callback.data)) await savePreferences(votes);
      } else {
        helpDue = true;
        await resume(callback);
      }
      return;
    }
    const message = update.message!;
    const command = message.text!.trim();
    if (message.date * 1000 < (nextCommand.get(command) ?? 0)) return;
    const started = Date.now();
    helpDue = command !== "/ajuda";
    try {
      if (command !== "/vagas") return await send(information(command));
      if (!page || started - page.fetched >= (page.partial ? 30_000 : cacheTime)) {
        await send("calma parsa 2 seconds");
        page = await refresh();
      } else {
        page = { ...page, items: rank(page.items, await preferences), cursor: 0, button: "" };
      }
      await sendPage(page);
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
      const vote = callback.data.startsWith("vote:");
      const repeated = used.has(callback.data);
      const valid = vote || continuation(callback);
      // O Telegram aguarda a confirmação mesmo se uma busca anterior ainda estiver em andamento.
      void answer(config.botToken, callback, !valid ? "Use /vagas para atualizar." :
        vote ? "Voto recebido." : repeated ? "Você já abriu esta página." : "Carregando vagas…");
      if (!valid || repeated) return Promise.resolve();
    } else if (String(message?.chat?.id) !== config.chatId || !Number.isFinite(message?.date) ||
        typeof message?.text !== "string" || !["/ajuda", "/perfil", "/vagas"].includes(message.text.trim())) {
      return Promise.resolve();
    }
    handled.add(update.update_id);
    if (handled.size > 512) handled.delete(handled.values().next().value!);
    clearTimeout(timer);
    const turn = ++activity;
    pending = pending.then(() => processUpdate(update)).catch(async () => {
      console.error("Não foi possível responder ao comando. O bot continuará em execução.");
      if (callback?.data?.startsWith("more:")) {
        await send("Não consegui carregar a próxima página. Toque em Ver mais vagas para tentar de novo.")
          .catch(() => console.error("Falha ao avisar sobre a página."));
      }
    }).finally(() => scheduleHelp(turn));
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
