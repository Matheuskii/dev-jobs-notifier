import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig, MAX_AGE_DAYS } from "./config.ts";
import { searchJobs } from "./notifier.ts";
import { acceptedCities, profiles } from "./profiles.ts";
import { escapeHtml, formatMessage, sendMessage } from "./telegram.ts";

type Config = ReturnType<typeof loadConfig>;

interface Update {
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
      body: JSON.stringify({ offset, timeout: 30, allowed_updates: ["message"] }),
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

async function replies(command: string, githubToken?: string): Promise<string[]> {
  switch (command) {
    case "/ajuda":
      return [[
        "<b>Comandos disponíveis</b>",
        "/vagas — Ver até cinco vagas em ordem de pontuação.",
        "/perfil — Consultar os perfis e as cidades da busca.",
        "/ajuda — Mostrar estes comandos.",
        "",
        "<b>Pesquisar por conta própria</b>",
        '<a href="https://www.infojobs.com.br/">InfoJobs</a> · <a href="https://www.catho.com.br/vagas/">Catho</a>',
        "Buscar no Google · " + [
          searchLink("Backend Java", 'vagas "Java" (júnior OR estágio OR trainee) ("São Paulo" OR remoto)'),
          searchLink("Suporte", 'vagas "suporte técnico" (júnior OR estágio) (Osasco OR Barueri OR "São Paulo")'),
          searchLink("Aprendiz", 'vagas "jovem aprendiz" administrativo (Osasco OR Barueri OR Carapicuíba)')
        ].join(" · "),
        "Os links externos não aplicam os filtros do bot."
      ].join("\n")];

    case "/perfil": {
      const lines = profiles.map(profile =>
        "<b>" + escapeHtml(profile.resume) + "</b>\n" + escapeHtml(profile.terms.join(", "))
      );
      lines.push("Cidades: " + escapeHtml(acceptedCities.join(", ")));
      lines.push("Vagas de entrada publicadas nos últimos " + MAX_AGE_DAYS + " dias. Remotas sem restrição de cidade.");
      lines.push("A busca exclui vagas exclusivas para PcD e tenta identificar exigências de experiência. Experiência desejável é aceita.");
      return [lines.join("\n\n")];
    }

    case "/vagas": {
      const { matches, failed } = await searchJobs(githubToken);
      const messages = matches.slice(0, 5).map(formatMessage);
      if (messages.length === 0) {
        return [failed
          ? "Busca incompleta. Não encontrei vagas nas fontes disponíveis. Tente novamente mais tarde."
          : "Nenhuma vaga corresponde aos perfis agora."];
      }
      if (failed) messages[0] = "Busca parcial. Uma fonte falhou.\n\n" + messages[0];
      return messages;
    }

    default:
      return [];
  }
}

export async function runBot(config: Config): Promise<void> {
  let offset = 0;
  let nextSend = 0;
  const nextCommand = new Map<string, number>();

  async function send(text: string) {
    const wait = nextSend - Date.now();
    if (wait > 0) await sleep(wait);
    await sendMessage(config.botToken, config.chatId, text);
    nextSend = Date.now() + 1100;
  }

  console.log("Bot em execução. Use Ctrl+C para encerrar.");

  while (true) {
    const updates = await getUpdates(config.botToken, offset);
    for (const { update_id, message } of updates) {
      if (update_id < offset) continue;
      // Avança também nos chats ignorados para não receber o mesmo lote novamente.
      offset = update_id + 1;
      if (!message?.text || String(message.chat.id) !== config.chatId) continue;

      const command = message.text.trim();
      if (!["/ajuda", "/perfil", "/vagas"].includes(command)) continue;

      // Uma repetição pode chegar durante a busca e só ser lida no próximo lote.
      const sentAt = message.date * 1000;
      if (sentAt < (nextCommand.get(command) ?? 0)) continue;

      const started = Date.now();
      try {
        if (command === "/vagas") await send("calma parsa 2 seconds");
        const messages = await replies(command, config.githubToken);
        for (const text of messages) await send(text);
      } catch {
        console.error("Não foi possível responder ao comando. O bot continuará em execução.");
      } finally {
        const cooldown = command === "/vagas" ? 15_000 : 3000;
        nextCommand.set(command, Math.max(started + cooldown, Date.now()));
      }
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
