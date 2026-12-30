import { loadConfig } from "./config.ts";
import { runNotifier } from "./notifier.ts";

try {
  process.exitCode = await runNotifier(loadConfig());
} catch (error) {
  console.error(error instanceof Error ? error.message : "Erro ao executar o notificador.");
  process.exitCode = 1;
}
