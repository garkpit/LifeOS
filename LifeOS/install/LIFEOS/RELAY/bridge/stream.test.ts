/**
 * Relay+ Phase 2: streaming replies (ISC-22–27). The renderer runs on a fake clock against recording deps for the
 * timing rules, and against FakeTelegram through the real TelegramClient for what lands on the phone.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CONFIRM_DATA, replyMarkup, TelegramClient, textPieces } from "./telegram.ts";
import { HELD_ACTION_MARK, heldActionLine } from "./handler.ts";
import { ReplyStream, retryAfterSeconds, STREAM_CURSOR, visibleText, type StreamDeps } from "./stream.ts";
import { FakeTelegram, FAKE_TOKEN } from "./testing/FakeTelegram.ts";

const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

/** A clock the test moves by hand; timers and sleeps fire only when it passes them. */
class Clock {
  t = 0;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private n = 0;
  now = () => this.t;
  set = (fn: () => void, ms: number) => { const id = ++this.n; this.timers.push({ at: this.t + ms, fn, id }); return id; };
  clear = (id: unknown) => { this.timers = this.timers.filter((x) => x.id !== id); };
  sleep = (ms: number) => new Promise<void>((resolve) => { this.set(resolve, ms); });
  async advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      await tick();
      const due = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.t = due.at;
      this.timers = this.timers.filter((x) => x !== due);
      due.fn();
    }
    this.t = end;
    await tick();
  }
}

type Call = { kind: "send" | "edit" | "remove" | "complete"; at: number; text: string };
function recording(clock: Clock, opts: { header?: string; rateLimitEdits?: number[] } = {}) {
  const calls: Call[] = [];
  const limits = [...(opts.rateLimitEdits ?? [])];
  let edits = 0;
  const deps: StreamDeps = {
    send: async (text) => { calls.push({ kind: "send", at: clock.t, text }); return 50; },
    edit: async (_id, text) => {
      edits++;
      if (limits[0] === edits) { limits.shift(); throw new Error("telegram editMessageText: 429 Too Many Requests: retry after 3"); }
      calls.push({ kind: "edit", at: clock.t, text });
    },
    remove: async () => { calls.push({ kind: "remove", at: clock.t, text: "" }); },
    complete: async (_id, body) => { calls.push({ kind: "complete", at: clock.t, text: body }); return { id: "1:50" }; },
    now: clock.now, sleep: clock.sleep, setTimer: clock.set, clearTimer: clock.clear,
    ...(opts.header ? { header: opts.header } : {}),
  };
  return { calls, stream: new ReplyStream(deps) };
}

describe("ISC-23: first delta sends, later ones edit at most once a second, 429 honoured, final always runs", () => {
  test("a reply written over 3 s: one send, edits ≥ 1 s apart, and the final", async () => {
    const clock = new Clock();
    const { calls, stream } = recording(clock);
    let text = "Hello";
    stream.preview(text);
    await clock.advance(0);
    expect(calls).toEqual([{ kind: "send", at: 0, text: `Hello${STREAM_CURSOR}` }]);
    for (let i = 0; i < 30; i++) { text += " word"; stream.preview(text); await clock.advance(100); }
    const edits = calls.filter((c) => c.kind === "edit");
    expect(edits.length).toBeGreaterThanOrEqual(2);
    expect(edits.length).toBeLessThanOrEqual(3);
    const times = calls.filter((c) => c.kind !== "complete").map((c) => c.at);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(1000);
    expect(edits.every((e) => e.text.endsWith(STREAM_CURSOR))).toBe(true);
    const done = stream.finish(`${text}.`);
    await clock.advance(0);
    expect((await done)?.id).toBe("1:50");
    expect(calls.at(-1)).toEqual({ kind: "complete", at: clock.t, text: `${text}.` });
    expect(stream.closed).toBe(true);
    // Nothing more is sent after the final, whatever arrives late.
    stream.preview(`${text} late`);
    await clock.advance(5000);
    expect(calls.at(-1)!.kind).toBe("complete");
  });

  test("a 429 holds edits for its retry_after, and the final waits it out too", async () => {
    const clock = new Clock();
    const { calls, stream } = recording(clock, { rateLimitEdits: [1] });
    let text = "a";
    stream.preview(text);
    await clock.advance(0);
    text += " b"; stream.preview(text);
    await clock.advance(1000); // the first edit at 1 000 ms is refused: retry after 3 s
    text += " c"; stream.preview(text);
    await clock.advance(1000);
    expect(calls.filter((c) => c.kind === "edit")).toEqual([]);
    await clock.advance(2000);
    expect(calls.filter((c) => c.kind === "edit").map((c) => c.at)).toEqual([4000]);
    expect(retryAfterSeconds(new Error("telegram editMessageText: 429 Too Many Requests: retry after 7"))).toBe(7);
    expect(retryAfterSeconds(new Error("telegram sendMessage: 400 Bad Request"))).toBeUndefined();
  });

  test("nothing streamed: finish hands the reply back to the caller to send", async () => {
    const clock = new Clock();
    const { calls, stream } = recording(clock);
    expect(await stream.finish("short")).toBeUndefined();
    expect(calls).toEqual([]);
    expect(stream.started()).toBe(false);
  });
});

describe("ISC-24: tags the bridge acts on never show mid-stream", () => {
  const cases: [string, string[]][] = [
    ["image tag", ["Here it is [[IM", "G:/tmp/chart.p", "ng]] and done."]],
    ["voice tag", ["Sure. [[VO", "IC", "E]] Talk soon."]],
    ["spoken line", ["The answer is 42.\nSPO", "KEN: It is forty", " two."]],
    ["yes/no marker", ["Shall I book it? ⟦ye", "sn", "o⟧"]],
  ];
  for (const [name, deltas] of cases) {
    test(name, async () => {
      const clock = new Clock();
      const { calls, stream } = recording(clock);
      let raw = "";
      const seen: string[] = [];
      for (const d of deltas) {
        raw += d;
        seen.push(visibleText(raw));
        stream.preview(raw);
        await clock.advance(1000);
      }
      const shown = [...seen, ...calls.map((c) => c.text)].join("\n");
      for (const leak of ["[[", "]]", "IMG", "G:/tmp", "VOICE", "VO", "SPO", "KEN", "forty", "⟦", "⟧", "yesno", "sn"]) expect(shown).not.toContain(leak);
    });
  }
  test("a last line that only starts like SPOKEN: shows once it is plainly something else", () => {
    expect(visibleText("Done.\nS")).toBe("Done.");
    expect(visibleText("Done.\nSo that is that")).toBe("Done.\nSo that is that");
  });
});

describe("ISC-26: a header line sits on top from the first edit", () => {
  test("first send, every edit and the final all start with it", async () => {
    const clock = new Clock();
    const header = "🕐 Sat 5 Dec 11:12";
    const { calls, stream } = recording(clock, { header });
    stream.preview("Working on it");
    await clock.advance(0);
    stream.preview("Working on it, nearly there");
    await clock.advance(1000);
    await Promise.all([stream.finish("All done."), clock.advance(0)]);
    expect(calls.length).toBe(3);
    expect(calls.every((c) => c.text.startsWith(`${header}\n`))).toBe(true);
  });
});

describe("Telegram: edits, deletes and the final reply (ISC-22, ISC-25, ISC-27)", () => {
  let fake: FakeTelegram;
  let tg: TelegramClient;
  const chat = "777003";
  beforeEach(() => { fake = new FakeTelegram().start(); tg = new TelegramClient({ token: FAKE_TOKEN, fetch: fake.fetcher() }); });
  afterEach(async () => { await fake.stop(); });

  /** The renderer wired as index.ts wires it, on real timers with a short spacing. */
  const telegramStream = () => new ReplyStream({
    send: async (text) => Number((await tg.sendText(chat, text, true)).id.split(":").pop()),
    edit: (id, text) => { const [piece] = textPieces(text, true); return tg.editText(chat, id, piece!.text, piece!.entities); },
    remove: (id) => tg.deleteMessage(chat, id),
    complete: (id, body) => { const { text, markup } = replyMarkup(body, HELD_ACTION_MARK); return tg.replaceText(chat, id, text, true, markup); },
    ref: (id) => `${chat}:${id}`,
    everyMs: 20,
  });

  test("ISC-22: editText and deleteMessage go through call(), a repeated edit is not an error, and a 429 is waited out", async () => {
    const { id } = await tg.sendText(chat, "one", false);
    const messageId = Number(id.split(":")[1]);
    await tg.editText(chat, messageId, "two");
    await tg.editText(chat, messageId, "two"); // Telegram: "message is not modified"
    fake.rateLimit = { count: 1, retryAfter: 1 };
    await tg.editText(chat, messageId, "three"); // 429, retry after 1 s: call() waits it out and edits once more
    fake.rateLimit = { count: 1, retryAfter: 600 };
    await expect(tg.editText(chat, messageId, "four")).rejects.toThrow(/429/); // past the cap: left to stream.ts
    await tg.deleteMessage(chat, messageId);
    expect(fake.edits.map((e) => e.text)).toEqual(["two", "three"]);
    expect(fake.deleted).toEqual([messageId]);
  });

  test("ISC-25: the final edit is formatted, a 9 000-character reply is split at words, buttons go on the last piece", async () => {
    const s = telegramStream();
    s.preview("Let me **look**");
    await fake.sentReach(1);
    const reply = `**Summary** first.\n\n${"alpha beta gamma ".repeat(560).trim()}\n\nPushing now.\n\n${heldActionLine("git push origin main")}`;
    expect(reply.length).toBeGreaterThan(9000);
    const last = await s.finish(reply);
    const first = fake.edits.at(-1)!;
    expect(first.message_id).toBe(fake.sent[0]!.message_id);
    expect(first.text.startsWith("Summary first.")).toBe(true); // bold markers became an entity
    expect(first.text).not.toContain(STREAM_CURSOR);
    expect(first.buttons).toEqual([]);
    const pieces = [first.text, ...fake.sent.slice(1).map((m) => m.text)];
    expect(pieces.length).toBe(3);
    expect(pieces.every((p) => p.length <= 4000)).toBe(true);
    for (const p of pieces.slice(0, -1)) expect(/(alpha|beta|gamma|first\.)$/.test(p.trimEnd())).toBe(true); // whole words only
    expect(fake.sent.at(-1)!.buttons).toEqual([[CONFIRM_DATA.yes, CONFIRM_DATA.no]]);
    expect(last?.id).toBe(`${chat}:${fake.sent.at(-1)!.message_id}`);
  });

  test("ISC-25: a short reply with a held action gets its buttons on the edited message itself", async () => {
    const s = telegramStream();
    s.preview("Ready to push");
    await fake.sentReach(1);
    await s.finish(`Ready to push.\n\n${heldActionLine("git push origin main")}`);
    expect(fake.sent.length).toBe(1);
    expect(fake.edits.at(-1)!.buttons).toEqual([[CONFIRM_DATA.yes, CONFIRM_DATA.no]]);
  });

  test("ISC-27: a turn that fails mid-stream ends with no cursor and a short note", async () => {
    const s = telegramStream();
    s.preview("Checking the logs");
    await fake.sentReach(1);
    s.preview("Checking the logs, found two");
    await fake.editsReach(1);
    const r = await s.fail("⚠️ Something went wrong on my side.");
    const last = fake.edits.at(-1)!.text;
    expect(last).not.toContain(STREAM_CURSOR.trim());
    expect(last).toBe("Checking the logs, found two\n\n⚠️ Something went wrong on my side.");
    expect(r?.id).toBe(`${chat}:${fake.sent[0]!.message_id}`);
  });

  test("an image-only reply removes the placeholder", async () => {
    const s = telegramStream();
    s.preview("Drawing it");
    await fake.sentReach(1);
    expect(await s.finish("")).toBeUndefined();
    expect(fake.deleted).toEqual([fake.sent[0]!.message_id]);
  });
});

describe("ISC-26: the reply time line is worked out when the first words go out", () => {
  test("a header function runs once, at the first send, and every later edit and the final reuse its line", async () => {
    const clock = new Clock();
    let asked = 0;
    const calls: Call[] = [];
    const stream = new ReplyStream({
      send: async (text) => { calls.push({ kind: "send", at: clock.t, text }); return 50; },
      edit: async (_id, text) => { calls.push({ kind: "edit", at: clock.t, text }); },
      remove: async () => {},
      complete: async (_id, body) => { calls.push({ kind: "complete", at: clock.t, text: body }); return { id: "1:50" }; },
      now: clock.now, sleep: clock.sleep, setTimer: clock.set, clearTimer: clock.clear,
      header: () => { asked++; return `[Sat 5 Dec 2026, 11:12:${String(clock.t / 1000).padStart(2, "0")} (UTC+00:00)]`; },
    });
    await clock.advance(3000); // thinking: nothing sent, no line worked out yet
    expect(asked).toBe(0);
    stream.preview("First words");
    await clock.advance(0);
    stream.preview("First words and more");
    await clock.advance(1000);
    await Promise.all([stream.finish("First words and more, done."), clock.advance(0)]);
    expect(asked).toBe(1);
    expect(calls.map((c) => c.text.split("\n")[0])).toEqual(Array(3).fill("[Sat 5 Dec 2026, 11:12:03 (UTC+00:00)]"));
    expect(calls[0]!.text).toBe("[Sat 5 Dec 2026, 11:12:03 (UTC+00:00)]\n\nFirst words ▌");
  });
});
