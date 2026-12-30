import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { configureWebhook, webhookSecret, webhookServer } from "../src/webhook.ts";

const secret = webhookSecret("a".repeat(40) + "+/=");

test("validates and encodes Render secrets", () => {
  assert.match(secret, /^[A-Za-z0-9_-]{32,256}$/);
  assert.throws(() => webhookSecret(""));
  assert.throws(() => webhookSecret("short"));
});

test("only acknowledges authenticated updates and never waits for the search", async t => {
  const updates: number[] = [];
  const server = webhookServer(secret, async update => {
    updates.push(update.update_id);
    await new Promise<void>(() => {});
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  const post = async (body: string, token: string, type = "application/json") =>
    (await fetch(base + "/telegram", {
      method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": token, "Content-Type": type },
      body, signal: AbortSignal.timeout(2000)
    })).status;
  assert.equal((await fetch(base + "/healthz")).status, 200);
  assert.equal((await fetch(base + "/telegram")).status, 404);
  assert.equal(await post("{}", "wrong"), 403);
  assert.equal(await post("{}", secret, "text/plain"), 415);
  assert.equal(await post("{}", secret), 400);
  assert.equal(await post("{", secret), 400);
  assert.equal(await post("x".repeat(140000), secret), 413);
  assert.equal(await post('{"update_id":42}', secret), 200);
  assert.deepEqual(updates, [42]);
});

test("registers Telegram over HTTPS and preserves updates on rollback", async t => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(options.body)) });
    return Response.json({ ok: true });
  });
  await assert.rejects(configureWebhook("fake", secret, "http://example.org"));
  await assert.rejects(configureWebhook("fake", secret, "https://example.org/wrong"));
  await configureWebhook("fake", secret, "https://example.org/");
  await configureWebhook("fake", "", undefined);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /setWebhook$/);
  assert.equal(calls[0].body.url, "https://example.org/telegram");
  assert.equal(calls[0].body.secret_token, secret);
  assert.deepEqual(calls[0].body.allowed_updates, ["message", "callback_query"]);
  assert.match(calls[1].url, /deleteWebhook$/);
  assert.equal(calls[1].body.drop_pending_updates, false);
});
