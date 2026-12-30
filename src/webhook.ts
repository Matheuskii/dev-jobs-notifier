import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { createHandler, type Update } from "./bot.ts";
import { loadConfig } from "./config.ts";

const path = "/telegram";
const maxBytes = 128 * 1024;

export function webhookSecret(value?: string) {
  if (!value || value.length < 32 || value.length > 192) {
    throw new Error("Defina WEBHOOK_SECRET com 32 a 192 caracteres aleatórios.");
  }
  // O valor gerado pela Render pode incluir caracteres que o Telegram não aceita.
  const secret = Buffer.from(value).toString("base64url");
  if (secret.length > 256) throw new Error("WEBHOOK_SECRET muito longo.");
  return secret;
}

function authenticated(request: IncomingMessage, secret: string) {
  const header = request.headers["x-telegram-bot-api-secret-token"];
  if (typeof header !== "string") return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function webhookServer(secret: string, handle: (update: Update) => Promise<void>) {
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      res.writeHead(200).end("ok");
      return;
    }
    if (req.method !== "POST" || req.url !== path) {
      res.writeHead(404).end();
      return;
    }
    if (!authenticated(req, secret)) {
      res.writeHead(403).end();
      return;
    }
    if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
      res.writeHead(415).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const update = JSON.parse(Buffer.concat(chunks).toString()) as Update;
      if (!Number.isSafeInteger(update?.update_id)) throw new Error();
      // A confirmação não deve depender da latência dos portais de vagas.
      void handle(update).catch(() => console.error("Falha ao processar atualização."));
      res.writeHead(200).end("ok");
    } catch {
      res.writeHead(400).end();
    }
  });
}

export async function configureWebhook(token: string, secret: string, base: string | undefined) {
  if (base !== undefined) {
    const url = URL.parse(base);
    if (!url || url.protocol !== "https:" || url.origin + "/" !== url.href ||
        url.username || url.password || url.port) {
      throw new Error("Informe a origem HTTPS pública do serviço.");
    }
    base = url.origin;
  }
  const method = base ? "setWebhook" : "deleteWebhook";
  const body = base ? {
    url: base + path, secret_token: secret, allowed_updates: ["message", "callback_query"],
    max_connections: 1, drop_pending_updates: false
  } : { drop_pending_updates: false };
  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok || (await response.json()).ok !== true) throw new Error();
  } catch {
    throw new Error("O Telegram não confirmou a alteração do webhook.");
  }
}

async function main() {
  const config = loadConfig(false);
  if (process.argv.includes("--disable")) {
    await configureWebhook(config.botToken, "", undefined);
    console.log("Webhook desativado. Atualizações pendentes preservadas.");
    return;
  }
  const secret = webhookSecret(process.env.WEBHOOK_SECRET);
  const port = Number(process.env.PORT || 10000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT inválida.");
  const server = webhookServer(secret, createHandler(config));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", resolve);
  });
  try {
    if (process.env.REGISTER_WEBHOOK === "true") {
      const base = process.env.RENDER_EXTERNAL_URL || process.env.WEBHOOK_URL;
      if (!base) throw new Error("URL pública ausente.");
      await configureWebhook(config.botToken, secret, base);
      console.log("Webhook confirmado pelo Telegram.");
    }
    console.log("Servidor HTTP iniciado.");
  } catch (error) {
    server.close();
    throw error;
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : "Falha ao iniciar.");
    process.exitCode = 1;
  });
}
