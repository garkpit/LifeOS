/**
 * FakeTelegram — a stand-in for Telegram's Bot API, for offline bridge tests: a small local server that answers the
 * methods the bridge uses. Tests queue messages "from" a user and read what the bot sent, edited or deleted.
 *
 * Ported from garkpit/Relayer (MIT, relays/TelegramRelay/Tools/testing/FakeTelegram.ts) and extended for Relay+:
 * file download, photos and voice notes, reactions, deleteMessage and rate-limit (429) injection.
 *
 * Point the PR's TelegramClient at it with its `fetch` option: `new TelegramClient({ token, fetch: fake.fetcher() })`.
 * Nothing here ever reaches the network; the server listens on 127.0.0.1 only.
 */
export interface SentMessage {
  readonly chat_id: string;
  readonly text: string;
  readonly reply_to: number | null;
  readonly message_id: number;
  /** What each button under the message sends back when tapped, row by row. Empty when there are none. */
  readonly buttons: string[][];
}
export interface SentFile { readonly method: "sendPhoto" | "sendVoice"; readonly chat_id: string; readonly name: string; readonly type: string; readonly bytes: number; readonly message_id: number }

export const FAKE_TOKEN = "123456:TEST-made-up-token";

export class FakeTelegram {
  readonly sent: SentMessage[] = [];
  readonly files: SentFile[] = [];
  readonly typing: string[] = [];
  /** Messages the bot changed after sending them. */
  readonly edits: { message_id: number; text: string; buttons: string[][] }[] = [];
  readonly deleted: number[] = [];
  readonly reactions: { message_id: number; emoji: string }[] = [];
  /** The command menu the bot asked Telegram to show. */
  commands: { command: string; description: string }[] = [];
  callbackAnswers = 0;
  /** The next this-many sendMessage calls fail as Telegram does when its own servers are in trouble (502). */
  failSends = 0;
  /** The next this-many sendMessage calls never answer (until the client gives up), like a connection that has quietly died. */
  hangSends = 0;
  /** The next this-many getUpdates polls never answer, fail with 502, or fail at the connection (reset). */
  hangPolls = 0;
  failPolls = 0;
  resetPolls = 0;
  /** The next this-many Bot API calls other than getUpdates fail at the connection (reset), before Telegram sees them. */
  resetNext = 0;
  /** The next this-many file downloads never answer. */
  hangDownloads = 0;
  /** Every Bot API call this fake answered, by method, in order (getUpdates left out). */
  readonly calls: string[] = [];
  /** The next this-many sendMessage/editMessageText/setMessageReaction calls get 429 with this retry_after (seconds). */
  rateLimit = { count: 0, retryAfter: 1 };
  /** The next this-many file downloads fail at the connection, as the 5 Dec test's voice notes did. */
  failDownloads = 0;
  /** Every call fails the way Telegram does for a bad token. */
  rejectToken = false;
  polls = 0;
  private updates: unknown[] = [];
  private files_: Map<string, Uint8Array> = new Map();
  private updateId = 100;
  private messageId = 0;
  private server: ReturnType<typeof Bun.serve> | null = null;

  constructor(private readonly token = FAKE_TOKEN) {}

  get apiRoot(): string { return `http://127.0.0.1:${this.server!.port}`; }

  start(): this {
    this.server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => this.handle(req) });
    return this;
  }

  async stop(): Promise<void> { await this.server?.stop(true); }

  /** A fetch for TelegramClient's `fetch` option: every api.telegram.org URL goes to this server instead. */
  fetcher(): (input: string, init?: RequestInit) => Promise<Response> {
    return (input, init) => {
      if (!input.startsWith("https://api.telegram.org/")) throw new Error(`FakeTelegram refused a non-Telegram URL in a test`);
      const reset = () => Promise.reject(Object.assign(new TypeError("ECONNRESET: The socket connection was closed unexpectedly"), { code: "ECONNRESET" }));
      const isFile = input.startsWith("https://api.telegram.org/file/");
      if (this.failDownloads > 0 && isFile) { this.failDownloads--; return reset(); }
      if (!isFile && input.endsWith("/getUpdates")) { if (this.resetPolls > 0) { this.resetPolls--; return reset(); } }
      else if (!isFile && this.resetNext > 0) { this.resetNext--; return reset(); }
      return fetch(input.replace("https://api.telegram.org", this.apiRoot), init);
    };
  }

  /** Queues a private text message from a user, as Telegram would deliver it. Returns its message id. */
  userSays(userId: number, text: string, firstName = "Test"): number {
    const message_id = ++this.messageId;
    this.updates.push({ update_id: ++this.updateId, message: { message_id, date: Math.floor(Date.now() / 1000), text, from: { id: userId, is_bot: false, first_name: firstName }, chat: { id: userId, type: "private", first_name: firstName } } });
    return message_id;
  }

  /** Queues a voice note from a user; its bytes are served from the file endpoint. Returns its message id. */
  userSendsVoice(userId: number, bytes: Uint8Array, duration = 3, firstName = "Test"): number {
    const message_id = ++this.messageId;
    const file_id = `voice-${message_id}`;
    this.files_.set(file_id, bytes);
    this.updates.push({ update_id: ++this.updateId, message: { message_id, date: Math.floor(Date.now() / 1000), voice: { file_id, file_unique_id: file_id, duration, mime_type: "audio/ogg", file_size: bytes.byteLength }, from: { id: userId, is_bot: false, first_name: firstName }, chat: { id: userId, type: "private", first_name: firstName } } });
    return message_id;
  }

  /** Queues a tap on a button under one of the bot's messages. `data` is what that button sends back. */
  userTaps(userId: number, messageId: number, data: string, firstName = "Test"): void {
    this.updates.push({ update_id: ++this.updateId, callback_query: { id: String(this.updateId), chat_instance: "1", data, from: { id: userId, is_bot: false, first_name: firstName }, message: { message_id: messageId, date: Math.floor(Date.now() / 1000), text: "menu", from: { id: 42, is_bot: true, first_name: "Test Bot" }, chat: { id: userId, type: "private", first_name: firstName } } } });
  }

  /** Queues a message in a group chat. */
  groupSays(userId: number, text: string): void {
    this.updates.push({ update_id: ++this.updateId, message: { message_id: ++this.messageId, date: Math.floor(Date.now() / 1000), text, from: { id: userId, is_bot: false, first_name: "Test" }, chat: { id: -500, type: "group", title: "A group" } } });
  }

  async sentReach(count: number, withinMs = 5000): Promise<void> { await this.reach(() => this.sent.length, count, withinMs, "messages from the bot", () => JSON.stringify(this.sent)); }
  async editsReach(count: number, withinMs = 5000): Promise<void> { await this.reach(() => this.edits.length, count, withinMs, "edited messages"); }
  async filesReach(count: number, withinMs = 5000): Promise<void> { await this.reach(() => this.files.length, count, withinMs, "files from the bot"); }

  private async reach(have: () => number, count: number, withinMs: number, what: string, detail?: () => string): Promise<void> {
    const until = Date.now() + withinMs;
    while (have() < count) {
      if (Date.now() > until) throw new Error(`expected ${count} ${what}, have ${have()}${detail ? `: ${detail()}` : ""}`);
      await Bun.sleep(10);
    }
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const fileMatch = /^\/file\/bot([^/]+)\/(.+)$/.exec(url.pathname);
    // Waits until the client gives up on the request (its timeout aborts it), as a dead connection does.
    const hang = () => new Promise<Response>((resolve) => req.signal.addEventListener("abort", () => resolve(new Response(null, { status: 499 }))));
    if (fileMatch) {
      if (this.hangDownloads > 0) { this.hangDownloads--; return hang(); }
      if (decodeURIComponent(fileMatch[1]!) !== this.token) return new Response("Unauthorized", { status: 401 });
      const bytes = this.files_.get(decodeURIComponent(fileMatch[2]!).replace(/^voice\//, "").replace(/\.oga$/, ""));
      return bytes ? new Response(bytes) : new Response("Not Found", { status: 404 });
    }
    const m = /^\/bot([^/]+)\/(\w+)$/.exec(url.pathname);
    const ok = (result: unknown) => Response.json({ ok: true, result });
    const fail = (code: number, description: string, extra: Record<string, unknown> = {}) => Response.json({ ok: false, error_code: code, description, ...extra }, { status: code });
    if (!m) return fail(404, "Not Found");
    if (this.rejectToken || decodeURIComponent(m[1]!) !== this.token) return fail(401, "Unauthorized");
    const method = m[2]!;
    if (method !== "getUpdates") this.calls.push(method);
    const isForm = (req.headers.get("content-type") ?? "").startsWith("multipart/form-data");
    const form = isForm ? await req.formData() : undefined;
    const body = (!isForm && req.method === "POST" ? await req.json().catch(() => ({})) : {}) as Record<string, unknown>;
    const limited = () => {
      if (this.rateLimit.count <= 0) return undefined;
      this.rateLimit.count--;
      return fail(429, `Too Many Requests: retry after ${this.rateLimit.retryAfter}`, { parameters: { retry_after: this.rateLimit.retryAfter } });
    };
    switch (method) {
      case "getMe":
        return ok({ id: 42, is_bot: true, first_name: "Test Bot", username: "relay_plus_test_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false });
      case "getWebhookInfo":
        return ok({ url: "", has_custom_certificate: false, pending_update_count: 0 });
      case "deleteWebhook":
        return ok(true);
      case "getUpdates": {
        this.polls++;
        if (this.hangPolls > 0) { this.hangPolls--; return hang(); }
        if (this.failPolls > 0) { this.failPolls--; return fail(502, "Bad Gateway"); }
        const offset = typeof body.offset === "number" ? body.offset : 0;
        this.updates = this.updates.filter((u) => (u as { update_id: number }).update_id >= offset);
        if (this.updates.length === 0) await Bun.sleep(25);
        return ok(this.updates);
      }
      case "sendMessage": {
        if (this.hangSends > 0) { this.hangSends--; return hang(); }
        if (this.failSends > 0) { this.failSends--; return fail(502, "Bad Gateway"); }
        const rl = limited(); if (rl) return rl;
        const reply = (body.reply_parameters as { message_id?: number } | undefined)?.message_id ?? null;
        const text = String(body.text);
        if (text.length > 4096) return fail(400, "Bad Request: message is too long");
        const message_id = ++this.messageId;
        this.sent.push({ chat_id: String(body.chat_id), text, reply_to: reply, message_id, buttons: buttonsOf(body.reply_markup) });
        return ok({ message_id, date: Math.floor(Date.now() / 1000), text, chat: { id: body.chat_id, type: "private" } });
      }
      case "editMessageText": {
        const rl = limited(); if (rl) return rl;
        const message_id = Number(body.message_id);
        const before = [...this.edits].reverse().find((e) => e.message_id === message_id) ?? this.sent.find((s) => s.message_id === message_id);
        const buttons = buttonsOf(body.reply_markup);
        if (!before) return fail(400, "Bad Request: message to edit not found");
        if (before.text === String(body.text) && JSON.stringify(before.buttons) === JSON.stringify(buttons)) return fail(400, "Bad Request: message is not modified");
        if (String(body.text).length > 4096) return fail(400, "Bad Request: MESSAGE_TOO_LONG");
        this.edits.push({ message_id, text: String(body.text), buttons });
        return ok({ message_id, date: Math.floor(Date.now() / 1000), text: body.text, chat: { id: body.chat_id, type: "private" } });
      }
      case "deleteMessage":
        this.deleted.push(Number(body.message_id));
        return ok(true);
      case "sendPhoto":
      case "sendVoice": {
        const file = form?.get(method === "sendPhoto" ? "photo" : "voice");
        if (!(file instanceof Blob)) return fail(400, "Bad Request: there is no file in the request");
        const message_id = ++this.messageId;
        this.files.push({ method, chat_id: String(form!.get("chat_id")), name: (file as File).name ?? "", type: file.type, bytes: file.size, message_id });
        return ok({ message_id, date: Math.floor(Date.now() / 1000), chat: { id: Number(form!.get("chat_id")), type: "private" } });
      }
      case "getFile": {
        const id = String(body.file_id);
        const bytes = this.files_.get(id);
        if (!bytes) return fail(400, "Bad Request: invalid file_id");
        return ok({ file_id: id, file_unique_id: id, file_size: bytes.byteLength, file_path: `voice/${id}.oga` });
      }
      case "setMessageReaction": {
        const rl = limited(); if (rl) return rl;
        this.reactions.push({ message_id: Number(body.message_id), emoji: String((body.reaction as { emoji?: string }[] | undefined)?.[0]?.emoji ?? "") });
        return ok(true);
      }
      case "answerCallbackQuery":
        this.callbackAnswers++;
        return ok(true);
      case "setMyCommands":
        this.commands = body.commands as { command: string; description: string }[];
        return ok(true);
      case "sendChatAction":
        this.typing.push(String(body.chat_id));
        return ok(true);
      default:
        return fail(404, `Not Found: method ${method}`);
    }
  }
}

function buttonsOf(markup: unknown): string[][] {
  const rows = (markup as { inline_keyboard?: { callback_data?: string }[][] } | undefined)?.inline_keyboard ?? [];
  return rows.map((row) => row.map((b) => String(b.callback_data)));
}
