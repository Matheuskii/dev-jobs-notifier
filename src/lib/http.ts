import { setTimeout as sleep } from "node:timers/promises";

const retryDelays = [1000, 3000];

export async function getText(url: string, headers: Record<string, string> = {}): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0) await sleep(retryDelays[attempt - 1]);

    let response: Response;
    let body: string;
    try {
      response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
      body = await response.text();
    } catch {
      if (attempt < retryDelays.length) continue;
      throw new Error("Erro de rede ou tempo limite excedido após 3 tentativas.");
    }

    if (response.ok) return body;

    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt === retryDelays.length) {
      throw new Error(`Falha HTTP ${response.status}`);
    }
  }
}

export async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  return JSON.parse(await getText(url, headers));
}
