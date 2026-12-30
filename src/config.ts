export const MAX_AGE_DAYS = 30;
export const MAX_ALERTS_PER_RUN = 10;

export function loadConfig(dryRun = process.argv.includes("--dry-run")) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim() || "";
  const githubToken = process.env.GITHUB_TOKEN?.trim() || undefined;

  if (!dryRun) {
    if (!botToken) throw new Error("Defina TELEGRAM_BOT_TOKEN no ambiente ou no .env.");
    if (!chatId) throw new Error("Defina TELEGRAM_CHAT_ID no ambiente ou no .env.");
  }

  return { dryRun, botToken, chatId, githubToken };
}
