import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig, MAX_AGE_DAYS } from "./config.ts";
import { searchJobs } from "./notifier.ts";
import { acceptedCities, profiles } from "./profiles.ts";
import { escapeHtml, formatMessage, sendMessage } from "./telegram.ts";

type Config = ReturnType<typeof loadConfig>;

interface Update {
  update_id: number;
  message?: { chat: { id: number }; text?: string };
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

async function replies(command: string, githubToken?: string): Promise<string[]> {
  switch (command) {
    case "/ajuda":
      return [[
        "<b>Comandos disponíveis</b>",
        "/vagas — Ver até cinco vagas em ordem de pontuação.",
        "/perfil — Consultar os perfis e as cidades da busca.",
        "/ajuda — Mostrar estes comandos."
      ].join("\n")];

    case "/perfil": {
      const lines = profiles.map(profile =>
        "<b>" + escapeHtml(profile.resume) + "</b>\n" + escapeHtml(profile.terms.join(", "))
      );
      lines.push("Cidades: " + escapeHtml(acceptedCities.join(", ")));
      lines.push("Vagas de entrada publicadas nos últimos " + MAX_AGE_DAYS + " dias. Remotas sem restrição de cidade.");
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

async function runBot(config: Config): Promise<void> {
  let offset = 0;
  console.log("Bot em execução. Use Ctrl+C para encerrar.");

  while (true) {
    const updates = await getUpdates(config.botToken, offset);
    for (const { update_id, message } of updates) {
      if (update_id < offset) continue;
      // Avança também nos chats ignorados para não receber o mesmo lote novamente.
      offset = update_id + 1;
      if (!message?.text || String(message.chat.id) !== config.chatId) continue;

      try {
        const messages = await replies(message.text.trim(), config.githubToken);
        for (const [index, text] of messages.entries()) {
          if (index > 0) await sleep(1100);
          await sendMessage(config.botToken, config.chatId, text);
        }
      } catch {
        console.error("Não foi possível responder ao comando. O bot continuará em execução.");
      }
    }
  }
}

try {
  await runBot(loadConfig(false));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Falha ao iniciar o bot.");
  process.exitCode = 1;
}
