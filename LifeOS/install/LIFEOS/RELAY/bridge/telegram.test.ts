/**
 * Relay's Telegram transport (telegram.ts) and the places the rest of the bridge reads a `tg:` handle.
 * Every id, token and name here is made up, and every Bot API call goes to a stub: nothing reaches the network.
 */
import { describe, expect, test } from "bun:test";
import { asDirect, ChatLanes, chatOf, CONFIRM_BUTTONS, DOWNLOAD_TIMEOUT_MS, mapUpdate, normalizeReaction, POLL_BACKOFF_MAX_MS, POLL_CLIENT_TIMEOUT_MS, POLL_TIMEOUT_S, principalOnlyGroup, RATE_LIMIT_MAX_WAIT_MS, replyMarkup, RETRY_BACKOFF_MS, scopeClaimsToBot, SEND_TIMEOUT_MS, splitText, TelegramCallError, TelegramClient, TG_SERVICE, TRANSPORT_RETRIES, updateSender, UPLOAD_TIMEOUT_MS } from "./telegram.ts";
import { HELD_ACTION_MARK, heldActionLine, principalTier, TELEGRAM_SERVICE } from "./handler.ts";
import { asksQuestion, tapbackIntent, YESNO_MARK } from "./tapback.ts";
import { principalThreadIds, resolvePrincipalThread } from "./thread.ts";

const ME = 100200300;
const HANDLE = `tg:${ME}`;
const priv = { id: ME, type: "private" };
const grp = { id: -1001, type: "group" };
const client = { username: "example_bot", download: async () => new Uint8Array([1]) };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the fixtures are Bot API JSON
const one = (u: unknown): any => { const out = mapUpdate(u, client); expect(out).toHaveLength(1); return out[0]; };

describe("mapUpdate", () => {
  test("a direct text maps to the principal's direct thread with the Telegram service", () => {
    const m = one({ update_id: 1, message: { message_id: 3, date: 1, chat: priv, from: { id: ME, is_bot: false }, text: "hi @example_bot" } });
    expect(m.space).toEqual({ id: `Telegram;-;${HANDLE}`, type: "direct", chatId: String(ME) });
    expect(m.message.id).toBe(`${ME}:3`);
    expect(m.message.sender).toEqual({ id: HANDLE, service: "Telegram" });
    expect(m.message.content).toEqual({ type: "text", text: "hi" });
  });

  test("a bot's message maps to nothing", () => {
    expect(mapUpdate({ update_id: 1, message: { message_id: 3, date: 1, chat: priv, from: { id: 5, is_bot: true }, text: "x" } }, client)).toEqual([]);
  });

  test("a photo carries its caption and album id; a reply wraps it", () => {
    const m = one({ update_id: 2, message: { message_id: 4, date: 1, chat: priv, from: { id: ME, is_bot: false }, photo: [{ file_id: "s" }, { file_id: "big" }], caption: "what is this", media_group_id: "77", reply_to_message: { message_id: 2 } } });
    expect(m.message.content.type).toBe("reply");
    expect(m.message.content.target).toEqual({ id: `${ME}:2`, space: { id: `Telegram;-;${HANDLE}` } });
    const inner = m.message.content.content;
    expect(inner).toMatchObject({ type: "attachment", name: "photo-4.jpg", mimeType: "image/jpeg", caption: "what is this", group: "77" });
  });

  test("a voice note goes in as an audio attachment, so the transcriber or the type-it reply handles it", () => {
    const m = one({ update_id: 3, message: { message_id: 5, date: 1, chat: priv, from: { id: ME, is_bot: false }, voice: { file_id: "v", mime_type: "audio/ogg" } } });
    expect(m.message.content).toMatchObject({ type: "attachment", name: "voice-5.ogg", mimeType: "audio/ogg" });
  });

  test("a sticker or other unsupported message maps to nothing", () => {
    expect(mapUpdate({ update_id: 4, message: { message_id: 6, date: 1, chat: priv, from: { id: ME, is_bot: false }, sticker: { file_id: "x" } } }, client)).toEqual([]);
  });

  test("a ✅ tap is a 👍 on the message the button sits on", () => {
    const m = one({ update_id: 9, callback_query: { id: "c", data: "confirm:yes", from: { id: ME, is_bot: false }, message: { message_id: 12, chat: priv } } });
    expect(m.message.content).toEqual({ type: "reaction", emoji: "👍", target: { id: `${ME}:12`, space: { id: `Telegram;-;${HANDLE}` } } });
    expect(m.message.id.startsWith("react:")).toBe(true);
  });

  test("a ❌ tap is a 👎; unknown callback data maps to nothing", () => {
    const m = one({ update_id: 10, callback_query: { id: "c", data: "confirm:no", from: { id: ME, is_bot: false }, message: { message_id: 12, chat: priv } } });
    expect(m.message.content.emoji).toBe("👎");
    expect(mapUpdate({ update_id: 11, callback_query: { id: "c", data: "other", from: { id: ME, is_bot: false }, message: { message_id: 12, chat: priv } } }, client)).toEqual([]);
  });

  test("a tap or reaction in a group stays a group message", () => {
    const t = one({ update_id: 12, callback_query: { id: "c", data: "confirm:yes", from: { id: ME, is_bot: false }, message: { message_id: 12, chat: grp } } });
    expect(t.space.type).toBe("group");
    const r = one({ update_id: 13, message_reaction: { chat: grp, message_id: 8, user: { id: ME, is_bot: false }, date: 1, old_reaction: [], new_reaction: [{ type: "emoji", emoji: "👍" }] } });
    expect(r.space).toEqual({ id: "telegram;+;-1001", type: "group", chatId: "-1001" });
  });

  test("only a newly added reaction counts", () => {
    const base = { chat: priv, message_id: 8, user: { id: ME, is_bot: false }, date: 1 };
    expect(mapUpdate({ update_id: 14, message_reaction: { ...base, old_reaction: [{ type: "emoji", emoji: "👍" }], new_reaction: [{ type: "emoji", emoji: "👍" }] } }, client)).toEqual([]);
    expect(mapUpdate({ update_id: 15, message_reaction: { ...base, old_reaction: [{ type: "emoji", emoji: "👍" }], new_reaction: [] } }, client)).toEqual([]);
    expect(one({ update_id: 16, message_reaction: { ...base, old_reaction: [], new_reaction: [{ type: "emoji", emoji: "👎" }] } }).message.content.emoji).toBe("👎");
  });

  test("updateSender names the Telegram user of a text, a tap and a reaction", () => {
    const text = { update_id: 1, message: { message_id: 3, date: 1, chat: priv, from: { id: ME, is_bot: false }, text: "hi" } };
    const tap = { update_id: 2, callback_query: { id: "c", data: "confirm:yes", from: { id: ME, is_bot: false }, message: { message_id: 5, chat: priv } } };
    const react = { update_id: 3, message_reaction: { chat: priv, message_id: 6, user: { id: ME, is_bot: false }, date: 1, old_reaction: [], new_reaction: [{ type: "emoji", emoji: "👍" }] } };
    for (const u of [text, tap, react]) expect(updateSender(u)).toBe(HANDLE);
    expect(updateSender({ update_id: 4 })).toBeUndefined();
  });
});

describe("the principal-only group", () => {
  const fake = (count: number | Error, status = "member"): any => ({ call: async (method: string) => {
    if (method === "getChatMemberCount") { if (count instanceof Error) throw count; return count; }
    return { status };
  } });
  test("only the principal and the bot: private", async () => { expect(await principalOnlyGroup(fake(2), "-1001", HANDLE, [HANDLE])).toBe(true); });
  test("a third member: a normal group", async () => { expect(await principalOnlyGroup(fake(3), "-1001", HANDLE, [HANDLE])).toBe(false); });
  test("a sender outside allowFrom: never", async () => { expect(await principalOnlyGroup(fake(2), "-1001", "tg:1", [HANDLE])).toBe(false); });
  test("a phone handle in allowFrom: never", async () => { expect(await principalOnlyGroup(fake(2), "-1001", "+15555550100", ["+15555550100"])).toBe(false); });
  test("the principal left: not private", async () => { expect(await principalOnlyGroup(fake(2, "left"), "-1001", HANDLE, [HANDLE])).toBe(false); });
  test("an API failure: not private", async () => { expect(await principalOnlyGroup(fake(new Error("down")), "-1001", HANDLE, [HANDLE])).toBe(false); });

  test("asDirect moves a reply and a reaction onto the direct thread and keeps the group chat id", () => {
    const reply = { space: { id: "telegram;+;-1001", type: "group", chatId: "-1001" }, message: { id: "-1001:7", sender: { id: HANDLE, service: TG_SERVICE }, direction: "inbound", timestamp: new Date(), content: { type: "reply", target: { id: "-1001:5", space: { id: "telegram;+;-1001" } }, content: { type: "text", text: "hi" } } } };
    const d = asDirect(reply as any);
    expect(d.space).toEqual({ id: `Telegram;-;${HANDLE}`, type: "direct", chatId: "-1001" });
    expect(d.message.content.target.space.id).toBe(`Telegram;-;${HANDLE}`);
    const react = { ...reply, message: { ...reply.message, id: "react:-1001:5:9", content: { type: "reaction", emoji: "👍", target: { id: "-1001:5", space: { id: "telegram;+;-1001" } } } } };
    expect(asDirect(react as any).message.content.target).toEqual({ id: "-1001:5", space: { id: `Telegram;-;${HANDLE}` } });
  });
});

describe("buttons", () => {
  test("a held action gets ✅ / ❌", () => {
    const body = `Done with the draft.\n\n${heldActionLine("deploy the site")}`;
    expect(body).toContain(HELD_ACTION_MARK);
    expect(replyMarkup(body, HELD_ACTION_MARK)).toEqual({ text: body, markup: CONFIRM_BUTTONS });
  });
  test("a marked yes/no question gets them, and the marker never leaves", () => {
    const r = replyMarkup(`Should I book it? ${YESNO_MARK}`, HELD_ACTION_MARK);
    expect(r.text).toBe("Should I book it?");
    expect(r.markup).toBe(CONFIRM_BUTTONS);
  });
  test("a plain reply gets none", () => { expect(replyMarkup("Booked.", HELD_ACTION_MARK)).toEqual({ text: "Booked." }); });
  test("the buttons carry no style or other non-standard field", () => {
    for (const b of CONFIRM_BUTTONS.inline_keyboard[0]!) expect(Object.keys(b).sort()).toEqual(["callback_data", "text"]);
  });
  test("asksQuestion counts the marker, so a tap on that reply answers it", () => {
    expect(asksQuestion(`Shall I? ${YESNO_MARK}`)).toBe(true);
    expect(asksQuestion("Booked.")).toBe(false);
  });
  test("a tap on an older message is stale and approves nothing", () => {
    const latest = { id: `${ME}:20`, direction: "outbound", source: "reply", text: heldActionLine("rm -rf build"), timestamp: "" } as any;
    expect(tapbackIntent("👍", `${ME}:12`, latest, true)).toEqual({ kind: "ignore", why: "stale" });
    expect(tapbackIntent("👍", `${ME}:20`, latest, true)).toEqual({ kind: "answer", text: "yes", replyTo: `${ME}:20` });
  });
});

describe("principal tier", () => {
  const msg = (id: string, service?: string) => ({ id: "1", sender: { id, service }, direction: "inbound", timestamp: new Date(), content: {} }) as any;
  test("the transport and the handler agree on the service name", () => { expect(TELEGRAM_SERVICE).toBe(TG_SERVICE); });
  // v10 dropped the iMessage-seen ratchet (an unmarked service is refused from the start), so principalTier takes no third argument.
  test("an allowlisted tg: handle over Telegram is the principal", () => {
    expect(principalTier(msg(HANDLE, "Telegram"), [HANDLE])).toBe(true);
  });
  test("a tg: handle not in allowFrom is not", () => { expect(principalTier(msg("tg:9", "Telegram"), [HANDLE])).toBe(false); });
  test("an allowlisted tg: entry that is not a plain user id is not", () => {
    expect(principalTier(msg("tg:abc", "Telegram"), ["tg:abc"])).toBe(false);
  });
  test("a phone number marked Telegram is not admitted by the Telegram rule", () => {
    expect(principalTier(msg("+15555550100", "Telegram"), ["+15555550100"])).toBe(false);
  });
  test("a tg: handle with no service, or over SMS, is not", () => {
    expect(principalTier(msg(HANDLE, undefined), [HANDLE])).toBe(false);
    expect(principalTier(msg(HANDLE, "SMS"), [HANDLE])).toBe(false);
  });
  test("iMessage rules are v10's: iMessage yes, SMS and an unmarked service no", () => {
    expect(principalTier(msg("+15555550100", "iMessage"), ["+15555550100"])).toBe(true);
    expect(principalTier(msg("+15555550100", "SMS"), ["+15555550100"])).toBe(false);
    expect(principalTier(msg("+15555550100", undefined), ["+15555550100"])).toBe(false);
  });
});

describe("the principal's thread", () => {
  test("a tg: handle has one own-line thread, under Telegram", () => {
    expect(principalThreadIds(HANDLE)).toEqual([`Telegram;-;${HANDLE}`]);
    expect(principalThreadIds("+15555550100")[0]).toBe("iMessage;-;+15555550100");
  });
  test("resolvePrincipalThread picks it with no log yet", () => {
    const store = { messages: () => [] };
    expect(resolvePrincipalThread([HANDLE], store, "/nonexistent-thread-root")).toEqual({ sender: HANDLE, thread: `Telegram;-;${HANDLE}` });
    expect(resolvePrincipalThread(["+15555550100"], store, "/nonexistent-thread-root")!.thread).toBe("iMessage;-;+15555550100");
  });
});

describe("TelegramClient", () => {
  const TOKEN = "123:secret-token-value";
  type Call = { url: string; body: any };
  const fakeFetch = (reply: (method: string, body: any) => unknown, calls: Call[] = []) => async (url: string, init?: RequestInit) => {
    const method = url.split("/").pop()!;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ url, body });
    return new Response(JSON.stringify(reply(method, body)));
  };

  test("an API error names the method and never the token", async () => {
    const c = new TelegramClient({ token: TOKEN, fetch: fakeFetch(() => ({ ok: false, error_code: 401, description: "Unauthorized" })) });
    const err = await c.call("getMe").catch((e: Error) => e.message);
    expect(err).toBe("telegram getMe: 401 Unauthorized");
    expect(err).not.toContain("secret");
  });

  test("an empty token is refused", () => { expect(() => new TelegramClient({ token: "" })).toThrow(); });

  test("sendText splits long text, quotes on the first piece, buttons on the last, bold entities at the right offsets", async () => {
    const calls: Call[] = [];
    let n = 0;
    const c = new TelegramClient({ token: TOKEN, fetch: fakeFetch(() => ({ ok: true, result: { message_id: ++n, date: 1 } }), calls) });
    const para = "word ".repeat(700).trim(); // 3499 chars
    const body = `**Start** ${para}\n\n   ${para} **End**`;
    const r = await c.sendText("42", body, true, CONFIRM_BUTTONS, 7);
    expect(calls.length).toBe(2);
    expect(calls[0]!.body.reply_parameters).toEqual({ message_id: 7, allow_sending_without_reply: true });
    expect(calls[1]!.body.reply_parameters).toBeUndefined();
    expect(calls[0]!.body.reply_markup).toBeUndefined();
    expect(calls[1]!.body.reply_markup).toEqual(CONFIRM_BUTTONS);
    for (const call of calls) for (const e of call.body.entities ?? []) {
      expect(call.body.text.slice(e.offset, e.offset + e.length)).toMatch(/^(Start|End)$/);
    }
    expect(calls.flatMap(c => c.body.entities ?? []).length).toBe(2);
    expect(r.id).toBe("42:2");
  });

  test("splitText keeps every piece under the limit and loses no word", () => {
    const text = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(" ");
    const parts = splitText(text, 4000);
    expect(parts.every((p: { text: string }) => p.text.length <= 4000)).toBe(true);
    expect(parts.map((p: { text: string }) => p.text).join(" ")).toBe(text);
    for (const p of parts) expect(text.slice(p.start, p.start + p.text.length)).toBe(p.text);
  });

  test("download refuses a file over 20 MB before fetching it", async () => {
    const calls: Call[] = [];
    const c = new TelegramClient({ token: TOKEN, fetch: fakeFetch(() => ({ ok: true, result: { file_path: "x", file_size: 30 * 1024 * 1024 } }), calls) });
    expect(await c.download("f").catch((e: Error) => e.message)).toBe("attachment over 20 MB");
    expect(calls.length).toBe(1);
  });

  test("a 409 (another bridge polls this bot) calls onConflict", async () => {
    const c = new TelegramClient({ token: TOKEN, fetch: fakeFetch(() => ({ ok: false, error_code: 409, description: "Conflict" })) });
    const it = c.updates(() => { throw new Error("conflict-exit"); });
    expect(await it.next().catch((e: Error) => e.message)).toBe("conflict-exit");
  });

  test("updates yields each update and confirms its offset only on the next poll", async () => {
    const calls: Call[] = [];
    // Every poll returns one more update, so the generator always pauses at a yield and the test can close it.
    // (A stub that answers [] forever would spin the poll loop without ever yielding.)
    const batches = [[{ update_id: 5 }, { update_id: 6 }], [{ update_id: 9 }]];
    const c = new TelegramClient({ token: TOKEN, fetch: fakeFetch(() => ({ ok: true, result: batches.shift() ?? [{ update_id: 99 }] }), calls) });
    const it = c.updates();
    expect((await it.next()).value.update_id).toBe(5);
    expect((await it.next()).value.update_id).toBe(6);
    expect(calls.length).toBe(1);
    expect(calls[0]!.body.offset).toBe(0);
    expect(calls[0]!.body.allowed_updates).toEqual(["message", "message_reaction", "callback_query"]);
    expect((await it.next()).value.update_id).toBe(9);
    expect(calls[1]!.body.offset).toBe(7);
    await it.return(undefined);
    expect(calls.length).toBe(2);
  });

  test("reactions outside Telegram's set are refused; ❤️ maps to its allowed spelling", () => {
    expect(normalizeReaction("❤️")).toBe("❤");
    expect(normalizeReaction("👀")).toBe("👀");
    expect(normalizeReaction("‼️")).toBeUndefined();
  });

  test("sendFile uploads multipart with the field the method needs", async () => {
    const calls: Call[] = [];
    const c = new TelegramClient({ token: TOKEN, fetch: fakeFetch(() => ({ ok: true, result: { message_id: 3, date: 1 } }), calls) });
    const r = await c.sendFile("sendVoice", "42", new Uint8Array([1, 2]), "voice.mp3", "audio/mpeg");
    expect(calls[0]!.url.endsWith("/sendVoice")).toBe(true);
    const form = calls[0]!.body as FormData;
    expect(form.get("chat_id")).toBe("42");
    expect((form.get("voice") as File).type).toBe("audio/mpeg");
    expect(r.id).toBe("42:3");
  });
});

describe("Vigil alerts reach a Telegram principal through Relay", () => {
  test("the own line in ownChannels.numbers is the tg: handle, and the text goes to send.ts with it", async () => {
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { relayLine, sendText } = await import("../../VIGIL/Tick.ts");
    const dir = mkdtempSync(join(tmpdir(), "relay-tg-vigil-"));
    const configPath = join(dir, "bridge-config.json");
    writeFileSync(configPath, JSON.stringify({ transport: "telegram", allowFrom: [HANDLE], ownChannels: { numbers: [HANDLE] } }));
    const prev = process.env.VIGIL_SEND;
    delete process.env.VIGIL_SEND;
    try {
      expect(relayLine(configPath)).toBe(HANDLE);
      const argv: string[][] = [];
      expect(await sendText("disk almost full", { configPath, spawn: async a => { argv.push(a); return { code: 0, err: "" }; } })).toBe(true);
      expect(argv[0]!.slice(-4)).toEqual([HANDLE, "disk almost full", "--origin", "vigil"]);
    } finally {
      if (prev === undefined) delete process.env.VIGIL_SEND; else process.env.VIGIL_SEND = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("send.ts on the Telegram transport", () => {
  test("a tg: send goes through the bot and is recorded on that user's direct thread", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { telegramTransmit } = await import("./send.ts");
    const { ConversationStore } = await import("./conversation.ts");
    const root = mkdtempSync(join(tmpdir(), "relay-tg-send-"));
    try {
      const store = new ConversationStore(root);
      const sent: { chatId: string; body: string }[] = [];
      const client = { sendText: async (chatId: string, body: string) => { sent.push({ chatId, body }); return { id: `${chatId}:5`, timestamp: new Date(0) }; } } as any;
      // Relay+ (ISC-38): the phone gets the time line on top; the record keeps the words alone.
      const stamp = (_chat: string, body: string) => `[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]\n\n${body}`;
      const r = await telegramTransmit({ to: HANDLE, body: "build finished", md: false, origin: "test" }, { client, store, stamp });
      expect(r).toEqual({ messageId: `${ME}:5` });
      expect(sent).toEqual([{ chatId: String(ME), body: "[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]\n\nbuild finished" }]);
      expect(store.messages(HANDLE, `Telegram;-;${HANDLE}`).map(m => m.text)).toEqual(["build finished"]);
      await expect(telegramTransmit({ to: "+15555550100", body: "x", md: false, origin: "test" }, { client, store, stamp })).rejects.toThrow("only to tg:");
      expect(sent.length).toBe(1);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("the setup helper", () => {
  test("sendersOf lists each person who wrote to the bot once, and never a bot", async () => {
    const { sendersOf } = await import("./telegram.ts");
    const s = sendersOf([
      { update_id: 1, message: { message_id: 1, chat: priv, from: { id: ME, is_bot: false, first_name: "Alex", username: "alex_example" }, text: "hi" } },
      { update_id: 2, message: { message_id: 2, chat: priv, from: { id: ME, is_bot: false, first_name: "Alex" }, text: "again" } },
      { update_id: 3, message: { message_id: 3, chat: grp, from: { id: 7, is_bot: true, first_name: "Other bot" }, text: "x" } },
      { update_id: 4, callback_query: { id: "c" } },
    ]);
    expect([...s]).toEqual([[HANDLE, "Alex"]]);
  });
});

describe("Relay+ transport retry (lost replies on a test Mac 2026-12-05; tightened in the 2026-12-13 audit)", () => {
  const ok = () => new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { headers: { "content-type": "application/json" } });
  const reset = () => Object.assign(new TypeError("ECONNRESET: The socket connection was closed unexpectedly"), { name: "TypeError", code: "ECONNRESET" });
  function client(failures: number, failWith: () => Error = reset) {
    const seen: { keepalive: unknown }[] = [];
    const logs: { event: string; data?: Record<string, unknown> }[] = [];
    const waits: number[] = [];
    const fetcher = (async (_url: string, init: RequestInit & { keepalive?: boolean }) => {
      seen.push({ keepalive: init.keepalive });
      if (seen.length <= failures) throw failWith();
      return ok();
    }) as unknown as typeof fetch;
    const tg = new TelegramClient({ token: "123456:TEST-made-up-token", fetch: fetcher, sleep: async (ms) => { waits.push(ms); }, log: (event, data) => logs.push({ event, ...(data ? { data } : {}) }) });
    return { tg, seen, logs, waits };
  }

  test("the timing rules: a few seconds a text, one retry after half a second, uploads and downloads longer", () => {
    expect(SEND_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
    expect(TRANSPORT_RETRIES).toBe(1);
    expect(RETRY_BACKOFF_MS).toBe(500);
    expect(UPLOAD_TIMEOUT_MS).toBeGreaterThan(SEND_TIMEOUT_MS);
    expect(DOWNLOAD_TIMEOUT_MS).toBeGreaterThan(SEND_TIMEOUT_MS);
    expect(POLL_CLIENT_TIMEOUT_MS).toBeGreaterThan(POLL_TIMEOUT_S * 1000);
  });

  test("a reset send is retried once on a fresh connection after 500 ms, logged with its cause and as a possible duplicate", async () => {
    const { tg, seen, logs, waits } = client(1);
    expect(await tg.call<{ message_id: number }>("sendMessage", { chat_id: 1, text: "hi" })).toEqual({ message_id: 7 });
    expect(seen).toEqual([{ keepalive: false }, { keepalive: false }]);
    expect(waits).toEqual([500]);
    expect(logs.map((l) => l.event)).toEqual(["telegram_retry", "telegram_retry_ok"]);
    expect(logs[0]!.data).toMatchObject({ method: "sendMessage", kind: "reset", code: "ECONNRESET", attempt: 1, possibleDuplicate: true });
    expect(logs[1]!.data).toEqual({ method: "sendMessage", attempts: 2 });
  });

  test("a timeout is retried too, and the log never carries the token", async () => {
    const { tg, logs } = client(1, () => Object.assign(new Error("timed out calling https://api.telegram.org/bot123456:TEST-made-up-token/sendMessage"), { name: "TimeoutError" }));
    await tg.call("sendMessage", { chat_id: 1, text: "hi" });
    expect(logs[0]!.data).toMatchObject({ kind: "timeout" });
    expect(JSON.stringify(logs)).not.toContain("TEST-made-up-token");
  });

  test("DNS and refused connections are named as such, and a non-send retry is never flagged as a possible duplicate", async () => {
    const dns = client(1, () => Object.assign(new TypeError("getaddrinfo ENOTFOUND api.telegram.org"), { code: "ENOTFOUND" }));
    await dns.tg.call("editMessageText", { chat_id: 1, message_id: 1, text: "x" });
    expect(dns.logs[0]!.data).toMatchObject({ kind: "dns", code: "ENOTFOUND" });
    expect(dns.logs[0]!.data?.possibleDuplicate).toBeUndefined();
    const refused = client(1, () => Object.assign(new TypeError("ECONNREFUSED: Unable to connect"), { code: "ECONNREFUSED" }));
    await refused.tg.call("sendMessage", { chat_id: 1, text: "x" });
    expect(refused.logs[0]!.data).toMatchObject({ kind: "connect" });
  });

  test("after the one retry the error is thrown and logged once with its cause; getUpdates is never retried here", async () => {
    const send = client(5);
    const err = await send.tg.call("sendMessage", { chat_id: 1, text: "hi" }).catch((e: TelegramCallError) => e);
    expect(err).toBeInstanceOf(TelegramCallError);
    expect(err).toMatchObject({ kind: "reset", code: "ECONNRESET" });
    expect(String((err as TelegramCallError).message)).toContain("ECONNRESET");
    expect(send.seen).toHaveLength(2);
    expect(send.logs.map((l) => l.event)).toEqual(["telegram_retry", "telegram_call_failed"]);
    expect(send.logs[1]!.data).toMatchObject({ method: "sendMessage", kind: "reset", attempts: 2 });
    const poll = client(5);
    await expect(poll.tg.call("getUpdates", { timeout: 0 })).rejects.toThrow("ECONNRESET");
    expect(poll.seen).toHaveLength(1);
    expect(poll.logs).toHaveLength(0); // the poll loop logs its own failures
  });

  test("typing gets one short attempt, never a retry, never throws, and its failure is logged", async () => {
    const { tg, seen, logs } = client(5);
    await expect(tg.typing("1", "start")).resolves.toBeUndefined();
    expect(seen).toEqual([{ keepalive: false }]);
    expect(logs.map((l) => l.event)).toEqual(["telegram_call_failed"]);
  });

  test("a Telegram refusal (4xx) is not retried, and is logged as telegram_refused with its status", async () => {
    let calls = 0;
    const logs: { event: string; data?: Record<string, unknown> }[] = [];
    const fetcher = (async () => { calls++; return new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: chat not found" }), { status: 400 }); }) as unknown as typeof fetch;
    const tg = new TelegramClient({ token: "123456:TEST-made-up-token", fetch: fetcher, log: (event, data) => logs.push({ event, ...(data ? { data } : {}) }) });
    await expect(tg.call("sendMessage", { chat_id: 1, text: "hi" })).rejects.toThrow("chat not found");
    expect(calls).toBe(1);
    expect(logs).toEqual([{ event: "telegram_refused", data: expect.objectContaining({ method: "sendMessage", kind: "refused", status: 400, attempts: 1 }) }]);
  });

  /** A fetcher that answers each attempt from a script of HTTP replies. */
  function scripted(replies: (() => Response)[]) {
    let i = 0;
    const logs: { event: string; data?: Record<string, unknown> }[] = [];
    const waits: number[] = [];
    const fetcher = (async () => replies[Math.min(i++, replies.length - 1)]!()) as unknown as typeof fetch;
    const tg = new TelegramClient({ token: "123456:TEST-made-up-token", fetch: fetcher, sleep: async (ms) => { waits.push(ms); }, log: (event, data) => logs.push({ event, ...(data ? { data } : {}) }) });
    return { tg, logs, waits, count: () => i };
  }
  const tooMany = (s: number) => () => new Response(JSON.stringify({ ok: false, error_code: 429, description: `Too Many Requests: retry after ${s}`, parameters: { retry_after: s } }), { status: 429 });
  const badGateway = () => new Response("<html>502 Bad Gateway</html>", { status: 502 });

  test("a 429 waits Telegram's retry_after, then sends once more", async () => {
    const s = scripted([tooMany(3), ok]);
    expect(await s.tg.call<{ message_id: number }>("sendMessage", { chat_id: 1, text: "hi" })).toEqual({ message_id: 7 });
    expect(s.waits).toEqual([3000]);
    expect(s.logs[0]).toMatchObject({ event: "telegram_retry", data: { kind: "rate_limited", status: 429, waitMs: 3000 } });
    expect(s.logs[0]!.data?.possibleDuplicate).toBeUndefined(); // Telegram answered: it did not post the first one
  });

  test("a 429 asking for longer than the cap is not waited out here: it is thrown with Telegram's wait in it", async () => {
    const s = scripted([tooMany(120), ok]);
    const err = await s.tg.call("sendMessage", { chat_id: 1, text: "hi" }).catch((e: TelegramCallError) => e);
    expect(err).toMatchObject({ kind: "rate_limited", status: 429, retryAfter: 120 });
    expect(String((err as TelegramCallError).message)).toMatch(/429 Too Many Requests: retry after 120/); // stream.ts reads this
    expect(s.count()).toBe(1);
    expect(120_000).toBeGreaterThan(RATE_LIMIT_MAX_WAIT_MS);
  });

  test("a 5xx (even an HTML one) is retried once after a short wait, then thrown as a server error", async () => {
    const once = scripted([badGateway, ok]);
    expect(await once.tg.call<{ message_id: number }>("sendMessage", { chat_id: 1, text: "hi" })).toEqual({ message_id: 7 });
    expect(once.logs[0]).toMatchObject({ event: "telegram_retry", data: { kind: "server", status: 502 } });
    const always = scripted([badGateway]);
    await expect(always.tg.call("sendMessage", { chat_id: 1, text: "hi" })).rejects.toThrow("telegram sendMessage: 502 HTTP 502");
    expect(always.count()).toBe(2);
  });

  test("a hung connection is cut off by the per-attempt timeout and retried on a fresh one", async () => {
    let attempt = 0;
    const fetcher = ((_url: string, init: RequestInit) => {
      attempt++;
      if (attempt === 1) return new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
      return Promise.resolve(ok());
    }) as unknown as typeof fetch;
    const logs: { event: string; data?: Record<string, unknown> }[] = [];
    const tg = new TelegramClient({ token: "123456:TEST-made-up-token", fetch: fetcher, sleep: async () => {}, log: (event, data) => logs.push({ event, ...(data ? { data } : {}) }) });
    const t0 = Date.now();
    expect(await tg.call<{ message_id: number }>("sendMessage", { chat_id: 1, text: "hi" }, { timeoutMs: 150 })).toEqual({ message_id: 7 });
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(logs[0]!.data).toMatchObject({ kind: "timeout", possibleDuplicate: true });
  });

  test("a reply whose body stops halfway times out and is retried, not reported as a Telegram refusal", async () => {
    let attempt = 0;
    const fetcher = ((_url: string, init: RequestInit) => {
      attempt++;
      if (attempt > 1) return Promise.resolve(ok());
      const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"ok":')); init.signal!.addEventListener("abort", () => c.error(init.signal!.reason)); } });
      return Promise.resolve(new Response(body));
    }) as unknown as typeof fetch;
    const logs: { event: string; data?: Record<string, unknown> }[] = [];
    const tg = new TelegramClient({ token: "123456:TEST-made-up-token", fetch: fetcher, sleep: async () => {}, log: (event, data) => logs.push({ event, ...(data ? { data } : {}) }) });
    expect(await tg.call<{ message_id: number }>("sendMessage", { chat_id: 1, text: "hi" }, { timeoutMs: 150 })).toEqual({ message_id: 7 });
    expect(logs[0]!.data).toMatchObject({ kind: "timeout" });
  });

  test("a voice upload is retried once with a fresh body; a file download is retried once on a fresh connection", async () => {
    const seen: { url: string; keepalive: unknown; hasFile: boolean }[] = [];
    const fetcher = (async (url: string, init: RequestInit & { keepalive?: boolean } = {}) => {
      const hasFile = init.body instanceof FormData && init.body.get("voice") instanceof Blob;
      seen.push({ url: url.replace(/bot[^/]+/, "bot"), keepalive: init.keepalive, hasFile });
      if (seen.length === 1 || seen.length === 4) throw reset();
      if (url.includes("/getFile")) return new Response(JSON.stringify({ ok: true, result: { file_path: "voice/a.oga", file_size: 3 } }));
      if (url.includes("/file/")) return new Response(new Uint8Array([1, 2, 3]));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 9, date: 1 } }));
    }) as unknown as typeof fetch;
    const tg = new TelegramClient({ token: "123456:TEST-made-up-token", fetch: fetcher, sleep: async () => {} });
    expect((await tg.sendFile("sendVoice", "1", new Uint8Array(4), "v.mp3", "audio/mpeg")).id).toBe("1:9");
    expect(seen.slice(0, 2).map((s) => s.hasFile)).toEqual([true, true]);
    expect(Array.from(await tg.download("f"))).toEqual([1, 2, 3]);
    const files = seen.filter((s) => s.url.includes("/file/"));
    expect(files).toHaveLength(2);
    expect(files.every((s) => s.keepalive === false)).toBe(true);
  });
});

describe("the poll loop (2026-12-13 audit)", () => {
  test("it recovers by itself from a hung poll, a reset, a 502 and a 429, logging each cause and the recovery", async () => {
    const { FakeTelegram, FAKE_TOKEN } = await import("./testing/FakeTelegram.ts");
    const fake = new FakeTelegram().start();
    try {
      const logs: { event: string; data?: Record<string, unknown> }[] = [];
      const waits: number[] = [];
      const fetcher = fake.fetcher();
      // A hung poll is cut off by its client timeout (shortened here; it is 65 s against Telegram's 50).
      const shortPoll = ((url: string, init: RequestInit) => fetcher(url, url.endsWith("/getUpdates") ? { ...init, signal: AbortSignal.any([init.signal!, AbortSignal.timeout(200)]) } : init)) as typeof fetch;
      const tg = new TelegramClient({ token: FAKE_TOKEN, fetch: shortPoll, sleep: async (ms) => { waits.push(ms); }, log: (event, data) => logs.push({ event, ...(data ? { data } : {}) }) });
      fake.hangPolls = 1; fake.resetPolls = 1; fake.failPolls = 1;
      fake.userSays(777, "still here?");
      const it = tg.updates(() => { throw new Error("conflict"); })[Symbol.asyncIterator]();
      const first = (await it.next()).value;
      expect(first.message.text).toBe("still here?");
      const errors = logs.filter((l) => l.event === "telegram_poll_error").map((l) => l.data?.kind);
      expect(errors.sort()).toEqual(["reset", "server", "timeout"]);
      expect(waits).toEqual([1000, 2000, 4000]);
      expect(logs.find((l) => l.event === "telegram_poll_recovered")?.data).toMatchObject({ failures: 3 });
    } finally { await fake.stop(); }
  });

  test("the backoff stops growing at 10 s, and a 429 on the poll waits Telegram's retry_after", async () => {
    let n = 0;
    const waits: number[] = [];
    const fetcher = (async () => {
      n++;
      if (n === 1) return new Response(JSON.stringify({ ok: false, error_code: 429, description: "Too Many Requests: retry after 7", parameters: { retry_after: 7 } }), { status: 429 });
      if (n <= 8) throw Object.assign(new TypeError("ECONNRESET"), { code: "ECONNRESET" });
      return new Response(JSON.stringify({ ok: true, result: [{ update_id: 1, message: { text: "x" } }] }));
    }) as unknown as typeof fetch;
    const tg = new TelegramClient({ token: "123456:TEST-made-up-token", fetch: fetcher, sleep: async (ms) => { waits.push(ms); } });
    await tg.updates()[Symbol.asyncIterator]().next();
    expect(waits).toEqual([7000, 2000, 4000, 8000, 10_000, 10_000, 10_000, 10_000]);
    expect(Math.max(...waits.slice(1))).toBe(POLL_BACKOFF_MAX_MS);
  });
});

describe("chat lanes: the poll loop never waits on a Telegram call (2026-12-13 audit)", () => {
  test("one chat's jobs run in order; a stuck job in one chat holds up no other chat; a failing job is reported and the lane goes on", async () => {
    const errors: unknown[] = [];
    const lanes = new ChatLanes((e) => errors.push(e));
    const done: string[] = [];
    let release!: () => void;
    const stuck = new Promise<void>((r) => { release = r; });
    lanes.run("A", async () => { await stuck; done.push("A1"); });
    lanes.run("A", async () => { done.push("A2"); });
    lanes.run("B", async () => { throw new Error("boom"); });
    await lanes.run("B", async () => { done.push("B2"); });
    expect(done).toEqual(["B2"]);
    expect(errors.map(String)).toEqual(["Error: boom"]);
    release();
    await lanes.run("A", async () => { done.push("A3"); });
    expect(done).toEqual(["B2", "A1", "A2", "A3"]);
  });

  test("chatOf names the chat of a text, a tap and a reaction", () => {
    expect(chatOf({ update_id: 1, message: { chat: { id: 5 } } })).toBe("5");
    expect(chatOf({ update_id: 2, callback_query: { message: { chat: { id: -9 } } } })).toBe("-9");
    expect(chatOf({ update_id: 3, message_reaction: { chat: { id: 6 } } })).toBe("6");
    expect(chatOf({ update_id: 4 })).toBe("-");
  });
});

describe("Relay+ duplicate check per bot (texts dropped after a bot change, 2026-12-06)", () => {
  test("the same chat id and message number on a new bot is a new text; on the same bot it is a duplicate", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { ConversationStore } = await import("./conversation.ts");
    const root = mkdtempSync(join(tmpdir(), "relay-claims-"));
    try {
      const oldBot = scopeClaimsToBot(new ConversationStore(root), 111);
      const newBot = scopeClaimsToBot(new ConversationStore(root), 222);
      const thread = `${TG_SERVICE};-;${HANDLE}`;
      expect(oldBot.claim(HANDLE, thread, `${ME}:7`)).toBe(true);
      expect(oldBot.claim(HANDLE, thread, `${ME}:7`)).toBe(false);
      expect(newBot.claim(HANDLE, thread, `${ME}:7`)).toBe(true);
      expect(newBot.claim(HANDLE, thread, `${ME}:7`)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
