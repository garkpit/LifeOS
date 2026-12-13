/**
 * Offline round trip for the Relay+ test harness (ISC-10): FakeTelegram + the PR's TelegramClient + fake-claude in a
 * warm stream-json run. A text goes in through getUpdates, a claude stand-in answers, the reply goes out through
 * sendMessage. Only 127.0.0.1 is used; FakeTelegram's fetcher refuses any non-Telegram URL.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TelegramClient } from "../telegram.ts";
import { FakeTelegram, FAKE_TOKEN } from "./FakeTelegram.ts";

const FAKE_CLAUDE = join(import.meta.dir, "fake-claude.ts");
const USER = 777001;
let fake: FakeTelegram;
let dir: string;
let child: ChildProcessWithoutNullStreams | undefined;

beforeEach(() => { fake = new FakeTelegram().start(); dir = mkdtempSync(join(tmpdir(), "relay-harness-")); });
afterEach(async () => { child?.kill("SIGKILL"); child = undefined; await fake.stop(); rmSync(dir, { recursive: true, force: true }); });

/** One warm stand-in run; resolves each written line with the next `result`, and hands unasked results to onReport. */
function warmRun(onReport: (text: string) => void) {
  const log = join(dir, "claude.jsonl");
  const env: Record<string, string | undefined> = { ...process.env, FAKE_CLAUDE_LOG: log, LIFEOS_TEXTING_SESSION: `tg:${USER}` };
  delete env.ANTHROPIC_API_KEY;
  child = spawn("bun", [FAKE_CLAUDE, "--print", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages", "--replay-user-messages", "--verbose", "--model", "opus"], { env: env as NodeJS.ProcessEnv });
  const waiting: ((t: string) => void)[] = [];
  let replayed = 0, answered = 0, buf = "", deltas = 0;
  child.stdout.on("data", (d) => {
    buf += d;
    for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
      const j = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
      if (j.type === "user" && j.isReplay) replayed++;
      if (j.type === "stream_event" && j.event?.delta?.type === "text_delta") deltas++;
      if (j.type === "result") {
        // A result belongs to a replayed line still waiting for one; with none waiting it is a background report.
        if (answered < replayed) { answered++; waiting.shift()?.(String(j.result)); } else onReport(String(j.result));
      }
    }
  });
  return {
    log,
    deltas: () => deltas,
    ask: (text: string) => new Promise<string>((resolve) => { waiting.push(resolve); child!.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n"); }),
  };
}

test("a text round-trips through FakeTelegram, TelegramClient and a warm fake-claude run", async () => {
  const client = new TelegramClient({ token: FAKE_TOKEN, fetch: fake.fetcher() });
  expect((await client.me()).username).toBe("relay_plus_test_bot");
  const chat = String(USER);
  const run = warmRun((report) => { void client.sendText(chat, report, false); });

  fake.userSays(USER, "hello");
  fake.userSays(USER, "and again");
  fake.userSays(USER, "bg 150");
  let seen = 0;
  for await (const u of client.updates()) {
    const reply = await run.ask(String(u.message.text));
    await client.sendText(chat, reply, false, undefined, u.message.message_id);
    if (++seen === 3) break;
  }
  await fake.sentReach(4);

  expect(fake.sent.map((m) => m.text)).toEqual(["new: hello", "continuing: and again", "launched", "background done: task-3"]);
  expect(fake.sent[0]!.reply_to).toBe(1);
  expect(run.deltas()).toBeGreaterThan(0);
  const calls = readFileSync(run.log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  // One warm process answered all three texts, with the API key scrubbed and the texting env passed through.
  expect(new Set(calls.map((c) => c.pid)).size).toBe(1);
  expect(calls.every((c) => c.hasApiKey === false && c.texting === `tg:${USER}` && c.model === "opus")).toBe(true);
});

test("FakeTelegram serves voice downloads, can fail them, and refuses non-Telegram URLs; one failed download is retried", async () => {
  const client = new TelegramClient({ token: FAKE_TOKEN, fetch: fake.fetcher(), sleep: async () => {} });
  fake.userSendsVoice(USER, new Uint8Array([0x4f, 0x67, 0x67, 0x53, 1, 2, 3]));
  let fileId = "";
  for await (const u of client.updates()) { fileId = u.message.voice.file_id; break; }
  fake.failDownloads = 1;
  expect(Array.from(await client.download(fileId)).slice(0, 4)).toEqual([0x4f, 0x67, 0x67, 0x53]); // reset, then a fresh retry
  fake.failDownloads = 2;
  await expect(client.download(fileId)).rejects.toThrow(/reset/);
  expect(Array.from(await client.download(fileId)).slice(0, 4)).toEqual([0x4f, 0x67, 0x67, 0x53]);
  expect(() => fake.fetcher()("https://example.com/")).toThrow(/non-Telegram/);
});

test("FakeTelegram answers 429 with retry_after (the client waits it out), records edits, deletes and files", async () => {
  const waits: number[] = [];
  const client = new TelegramClient({ token: FAKE_TOKEN, fetch: fake.fetcher(), sleep: async (ms) => { waits.push(ms); } });
  const { id } = await client.sendText(String(USER), "first", false);
  const messageId = Number(id.split(":")[1]);
  fake.rateLimit = { count: 1, retryAfter: 2 };
  await client.call("editMessageText", { chat_id: USER, message_id: messageId, text: "second" });
  expect(waits).toEqual([2000]);
  await client.call("deleteMessage", { chat_id: USER, message_id: messageId });
  await client.sendFile("sendVoice", String(USER), new Uint8Array(2048), "reply.ogg", "audio/ogg");
  expect(fake.edits.map((e) => e.text)).toEqual(["second"]);
  expect(fake.deleted).toEqual([messageId]);
  expect(fake.files[0]).toMatchObject({ method: "sendVoice", name: "reply.ogg", bytes: 2048 });
});

test("over real HTTP: a hung send, a reset and a 502 are each retried once and delivered once (2026-12-13 audit)", async () => {
  const logs: { event: string; data?: Record<string, unknown> }[] = [];
  const client = new TelegramClient({ token: FAKE_TOKEN, fetch: fake.fetcher(), sleep: async () => {}, log: (event, data) => logs.push({ event, ...(data ? { data } : {}) }) });
  const send = (text: string) => client.call("sendMessage", { chat_id: USER, text }, { timeoutMs: 300 });
  fake.hangSends = 1;
  await send("after a hang");
  fake.resetNext = 1;
  await send("after a reset");
  fake.failSends = 1;
  await send("after a 502");
  expect(fake.sent.map((m) => m.text)).toEqual(["after a hang", "after a reset", "after a 502"]);
  expect(logs.filter((l) => l.event === "telegram_retry").map((l) => l.data?.kind)).toEqual(["timeout", "reset", "server"]);
  expect(logs.filter((l) => l.event === "telegram_retry_ok")).toHaveLength(3);
});
