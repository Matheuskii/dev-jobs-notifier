import { createConnection } from "node:net";
import { recordVote, type Votes } from "./advisor.ts";

// A instância gratuita é interna. Apenas GET e SET são usados, uma operação por conexão.
export function command(host: string, args: string[], port = 6379): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    const fail = () => { socket.destroy(); reject(new Error("Preferências indisponíveis.")); };
    socket.setTimeout(1500, fail);
    socket.once("error", fail);
    socket.once("end", fail);
    socket.once("connect", () => socket.write("*" + args.length + "\r\n" +
      args.map(a => "$" + Buffer.byteLength(a) + "\r\n" + a + "\r\n").join("")));
    let response = "";
    socket.on("data", data => {
      response += data.toString();
      if (response.length > 32768) return fail();
      const end = response.indexOf("\r\n");
      if (end < 0) return;
      const first = response.slice(0, end);
      if (first === "+OK" || first === "$-1") resolve("");
      else if (/^\$\d+$/.test(first)) {
        const length = Number(first.slice(1));
        if (response.length < end + length + 4) return;
        resolve(response.slice(end + 2, end + 2 + length));
      } else return fail();
      socket.destroy();
    });
  });
}

const key = "jobs:preferences:v1";
// Uma leitura que falhou não autoriza substituir o histórico por uma lista vazia.
const unread = new WeakSet<Votes>();

export async function loadPreferences(host = process.env.FEEDBACK_HOST): Promise<Votes> {
  const votes: Votes = new Map();
  if (!host) return votes;
  try {
    const raw = await command(host, ["GET", key]);
    if (raw) for (const vote of JSON.parse(raw)) {
      if (typeof vote === "string") recordVote(votes, vote);
    }
    console.log("Preferências conectadas.");
  } catch {
    unread.add(votes);
    console.warn("Preferências em memória nesta sessão.");
  }
  return votes;
}

export async function savePreferences(votes: Votes, host = process.env.FEEDBACK_HOST) {
  if (!host || unread.has(votes)) return false;
  const rows = [...votes].map(([id, v]) => "vote:" + (v.value > 0 ? "u" : "d") + ":" + id + ":" + v.features);
  try {
    await command(host, ["SET", key, JSON.stringify(rows), "EX", "7776000"]);
    return true;
  } catch {
    console.warn("Voto salvo apenas nesta sessão.");
    return false;
  }
}
