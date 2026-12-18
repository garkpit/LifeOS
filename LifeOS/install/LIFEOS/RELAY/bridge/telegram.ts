/**
 * Telegram transport for Tex (`transport: "telegram"` in the bridge config).
 *
 * For a principal without iMessage: the bridge long-polls one Telegram bot with getUpdates and answers through the
 * Bot API. Everything above the transport (handler.ts, session.ts, the thread, the guard) sees the same message
 * shapes the Linq transport produces, so the line behaves the same: 👀 on receipt, typing, progress, stop, 👍/👎 as
 * yes/no, ask first.
 *
 * Identity: a Telegram user is the handle `tg:<numeric user id>`. Telegram's servers set that id on every update,
 * so it cannot be typed or spoofed by a sender. Only handles in bridge-config allowFrom drive the DA; Security Rings
 * members may list the same handles (LIFEOS/RINGS/policy.ts).
 *
 * The bot token lives in the install .env as LIFEOS_RELAY_TELEGRAM_BOT_TOKEN and is never logged.
 *
 * API: https://core.telegram.org/bots/api
 */
import { richText } from "./linq.ts";
import type { IncomingMessage, MessageSpace } from "./handler.ts";
import { YESNO_MARK } from "./tapback.ts";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
type Update = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- Bot API JSON, validated field by field below

export const TG_SERVICE = "Telegram";
export const TELEGRAM_TOKEN_ENV = "LIFEOS_RELAY_TELEGRAM_BOT_TOKEN";
/** A Telegram handle as Relay names a Telegram user. */
export const TG_HANDLE = /^tg:\d+$/;
export const handleFor = (userId: number | string): string => `tg:${userId}`;

/**
 * Relay+: tie the bridge's duplicate check to this bot. A text's id is `<chat id>:<message number>`, and in a direct
 * chat the chat id is the person's own id, the same for every bot. Message numbers count per bot, so after the
 * principal moved to a new bot (a test Mac, 2026-12-06) its numbers matched ones the old bot had already claimed
 * and those texts were dropped as duplicates. Claims made before this change no longer match anything; Telegram's
 * update offset already keeps the current bot from sending a text twice.
 */
export function scopeClaimsToBot<S extends { claim(sender: string, thread: string, id: string): boolean }>(store: S, botId: number): S {
  const claim = store.claim.bind(store);
  store.claim = (sender, thread, id) => claim(sender, thread, `bot${botId}:${id}`);
  return store;
}

/** Direct chats keep the `<service>;-;<sender>` shape the thread log is keyed by; groups are `telegram;+;<chat id>`. */
export function threadIdFor(chatId: number | string, isGroup: boolean, sender: string): string {
  return isGroup ? `telegram;+;${chatId}` : `${TG_SERVICE};-;${sender}`;
}

export interface Mapped { space: MessageSpace & { chatId: string }; message: IncomingMessage }

/** Bots may download files up to 20 MB through the Bot API. */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
/** Telegram rejects a text over 4096 characters; 4000 leaves room. */
export const MAX_TEXT = 4000;
/**
 * Relay+ transport timing (2026-12-13 audit). A Bot API call gets SEND_TIMEOUT_MS per attempt. After a failure with
 * no answer from Telegram (timeout, reset, DNS, refused) or a 5xx, it waits RETRY_BACKOFF_MS and tries once more on
 * a fresh connection, so a text gives up after about 10 s instead of 48 s. Uploads and file downloads get longer per
 * attempt and the same one retry. A 429 is waited out (Telegram's retry_after, up to RATE_LIMIT_MAX_WAIT_MS) and
 * tried once more. Any other 4xx is Telegram refusing the request and is never retried. getUpdates is never retried
 * here: its loop backs off (up to POLL_BACKOFF_MAX_MS) and polls again.
 */
export const SEND_TIMEOUT_MS = 5_000;
export const UPLOAD_TIMEOUT_MS = 60_000;
export const DOWNLOAD_TIMEOUT_MS = 60_000;
export const TRANSPORT_RETRIES = 1;
export const RETRY_BACKOFF_MS = 500;
export const RATE_LIMIT_MAX_WAIT_MS = 30_000;
/** Telegram holds a long poll this many seconds; the client waits longer than that before it gives up on the poll. */
export const POLL_TIMEOUT_S = 50;
export const POLL_CLIENT_TIMEOUT_MS = 65_000;
export const POLL_BACKOFF_MAX_MS = 10_000;
/** Relay+: "typing…" and the 👀 receipt are cosmetic: one short attempt, no retry, so they never hold anything up. */
export const TYPING_TIMEOUT_MS = 5_000;
export const ACK_TIMEOUT_MS = 5_000;
/** A bot token as it appears in an API URL; scrubbed from anything logged. */
const TOKEN_IN_TEXT = /bot\d+:[\w-]+/g;
const scrub = (s: string): string => s.replace(TOKEN_IN_TEXT, "bot<token>");
/** Methods that post something new: repeating one after a timeout or reset can post it twice. */
const POSTS = new Set(["sendMessage", "sendPhoto", "sendVoice", "sendDocument", "sendAudio"]);

/** Why a call failed: no answer (timeout, reset, dns, connect, network), or Telegram's answer (rate_limited, server, refused). */
export type FailureKind = "timeout" | "reset" | "dns" | "connect" | "network" | "rate_limited" | "server" | "refused";

/** A failed Bot API call. The message keeps the `telegram <method>: <code> <description>` shape callers match on. */
export class TelegramCallError extends Error {
  constructor(readonly method: string, readonly kind: FailureKind, detail: string, readonly status?: number, readonly code?: string, readonly retryAfter?: number) {
    super(`telegram ${method}: ${scrub(detail)}`);
    this.name = "TelegramCallError";
  }
}

/** A fetch that threw (no HTTP answer, or the body stopped), classified by what Bun reports. */
export function transportFailure(method: string, error: unknown): TelegramCallError {
  const e = error as { name?: string; code?: unknown; message?: string } | undefined;
  const name = e?.name ?? "Error";
  const code = typeof e?.code === "string" ? e.code : undefined;
  const text = `${code ?? ""} ${String(e?.message ?? error)}`;
  const kind: FailureKind = name === "TimeoutError" || name === "AbortError" || /timed? ?out/i.test(text) ? "timeout"
    : /ECONNRESET|EPIPE|ConnectionClosed|socket connection was closed/i.test(text) ? "reset"
    : /ENOTFOUND|EAI_AGAIN|getaddrinfo|DNS/i.test(text) ? "dns"
    : /ECONNREFUSED|ConnectionRefused|FailedToOpenSocket|EHOSTUNREACH|ENETUNREACH|Unable to connect/i.test(text) ? "connect"
    : "network";
  return new TelegramCallError(method, kind, `${kind}: ${name}: ${String(e?.message ?? error).slice(0, 120)}`, undefined, code);
}

/** Per-call overrides: the timeout per attempt, how many retries, and a refusal that means "already done" (not an error). */
export interface CallOptions { timeoutMs?: number; retries?: number; ignore?: RegExp }

/** ✅ / ❌ under a held action or a yes/no question. A tap is read as a 👍 / 👎 on that message (mapUpdate). */
export const CONFIRM_DATA = { yes: "confirm:yes", no: "confirm:no" } as const;
export const CONFIRM_BUTTONS = { inline_keyboard: [[
  { text: "✅ Yes", callback_data: CONFIRM_DATA.yes },
  { text: "❌ No", callback_data: CONFIRM_DATA.no },
]] };

const at = (unix?: number): Date => (typeof unix === "number" ? new Date(unix * 1000) : new Date());
const isGroupChat = (chat: { type?: string } | undefined): boolean => chat?.type === "group" || chat?.type === "supergroup";

/** The Telegram user who sent an update, as a handle, or undefined when the update names no user. */
export function updateSender(u: Update): string | undefined {
  const id = u?.message?.from?.id ?? u?.callback_query?.from?.id ?? u?.message_reaction?.user?.id;
  return typeof id === "number" ? handleFor(id) : undefined;
}

/**
 * One Bot API update → zero or more handler messages. A caption with a photo is one message: the attachment
 * carries it. A ✅ / ❌ tap and an emoji reaction both become a reaction on the message they were made on, so the
 * tapback rules (tapback.ts) decide them: only the DA's newest reply counts, and only one that asked something.
 */
export function mapUpdate(u: Update, client: Pick<TelegramClient, "username" | "download">): Mapped[] {
  const m = u?.message;
  if (m?.from && !m.from.is_bot && m.chat && typeof m.message_id === "number") {
    const chatId = String(m.chat.id);
    const isGroup = isGroupChat(m.chat);
    const sender = handleFor(m.from.id);
    const space = { id: threadIdFor(chatId, isGroup, sender), type: isGroup ? "group" : "direct", chatId };
    const content = messageContent(m, client);
    if (!content) return [];
    const wrapped = m.reply_to_message?.message_id
      ? { type: "reply", target: { id: `${chatId}:${m.reply_to_message.message_id}`, space: { id: space.id }, ...repliedTo(m.reply_to_message) }, content }
      : content;
    return [{ space, message: { id: `${chatId}:${m.message_id}`, sender: { id: sender, service: TG_SERVICE }, direction: "inbound", timestamp: at(m.date), content: wrapped } }];
  }
  const cq = u?.callback_query;
  if (cq?.from && !cq.from.is_bot && cq.message?.chat && typeof cq.message.message_id === "number" && (cq.data === CONFIRM_DATA.yes || cq.data === CONFIRM_DATA.no)) {
    return [reaction(cq.message.chat, cq.from.id, cq.message.message_id, cq.data === CONFIRM_DATA.yes ? "👍" : "👎", u.update_id, new Date())];
  }
  const r = u?.message_reaction;
  if (r?.user && !r.user.is_bot && r.chat && typeof r.message_id === "number") {
    // Only a newly added emoji counts; removing a reaction never answers anything.
    const before = new Set((r.old_reaction ?? []).map((x: { emoji?: string }) => x.emoji));
    const added = (r.new_reaction ?? []).find((x: { type?: string; emoji?: string }) => x.type === "emoji" && x.emoji && !before.has(x.emoji));
    if (!added) return [];
    return [reaction(r.chat, r.user.id, r.message_id, added.emoji, u.update_id, at(r.date))];
  }
  return [];
}

/**
 * Relay+ phrase doors: what the replied-to message said and whether the bot wrote it, as Telegram sent it with the
 * reply. Only doors.ts reads these (a door may act on a reply to one of its own receipts); the handler and the
 * assistant's prompt use the target's id alone, as before.
 */
function repliedTo(r: Update): { text?: string; fromBot?: boolean } {
  const said = typeof r?.text === "string" ? r.text : typeof r?.caption === "string" ? r.caption : undefined;
  return { ...(said ? { text: said.slice(0, 4096) } : {}), ...(r?.from ? { fromBot: r.from.is_bot === true } : {}) };
}

function reaction(chat: { id: number | string; type?: string }, userId: number, messageId: number, emoji: string, updateId: unknown, when: Date): Mapped {
  const chatId = String(chat.id);
  const isGroup = isGroupChat(chat);
  const sender = handleFor(userId);
  const space = { id: threadIdFor(chatId, isGroup, sender), type: isGroup ? "group" : "direct", chatId };
  return { space, message: {
    id: `react:${chatId}:${messageId}:${String(updateId)}`, sender: { id: sender, service: TG_SERVICE }, direction: "inbound", timestamp: when,
    content: { type: "reaction", emoji, target: { id: `${chatId}:${messageId}`, space: { id: space.id } } },
  } };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function messageContent(m: Update, client: Pick<TelegramClient, "username" | "download">): any {
  if (typeof m.text === "string" && m.text.trim()) return { type: "text", text: stripBotMention(m.text, client.username) };
  // A voice note goes in as audio: session.ts transcribes it where a local transcriber is installed, and the handler
  // asks the principal to type it where none is.
  const voice = m.voice ?? m.audio;
  if (voice?.file_id) {
    return { type: "attachment", name: m.audio?.file_name ?? `voice-${m.message_id}.ogg`, mimeType: voice.mime_type ?? "audio/ogg", caption: m.caption ?? "", read: () => client.download(voice.file_id) };
  }
  const file = m.document ?? (Array.isArray(m.photo) ? m.photo[m.photo.length - 1] : undefined);
  if (!file?.file_id) return undefined;
  // index.ts hands `caption` to ingestAttachment, so a photo and its caption are one question.
  const content: Record<string, unknown> = {
    type: "attachment", name: m.document?.file_name ?? `photo-${m.message_id}.jpg`, mimeType: m.document?.mime_type ?? "image/jpeg",
    caption: m.caption ?? "", read: () => client.download(file.file_id),
  };
  // Photos sent together share a media_group_id; index.ts joins them into one message.
  if (m.media_group_id) content.group = String(m.media_group_id);
  return content;
}

/**
 * A group whose only members are one principal and this bot is that principal's direct line in another window.
 * Checked on every message, never cached, so the moment anyone else joins, the group falls back to the strict
 * group path in handler.ts, which stays silent (the Bot API cannot list a group's members, so groupMembers is
 * absent there). Any API failure counts as "not private".
 */
export async function principalOnlyGroup(client: Pick<TelegramClient, "call">, chatId: string, sender: string, allowFrom: readonly string[]): Promise<boolean> {
  if (!allowFrom.includes(sender) || !TG_HANDLE.test(sender)) return false;
  try {
    const count = await client.call<number>("getChatMemberCount", { chat_id: chatId });
    if (count !== 2) return false;
    const member = await client.call<{ status: string }>("getChatMember", { chat_id: chatId, user_id: Number(sender.slice(3)) });
    return ["creator", "administrator", "member"].includes(member.status);
  } catch { return false; }
}

/** The chat an update belongs to, for ChatLanes; updates that name no chat share one lane. */
export function chatOf(u: Update): string {
  const id = u?.message?.chat?.id ?? u?.callback_query?.message?.chat?.id ?? u?.message_reaction?.chat?.id;
  return id === undefined || id === null ? "-" : String(id);
}

/**
 * Relay+ (2026-12-13 audit): one queue per chat, so the poll loop hands an update over and polls again at once.
 * Jobs in one chat run in arrival order; a slow job holds up only its own chat. A job that throws is reported to
 * `onError` and the lane carries on.
 */
export class ChatLanes {
  private readonly tails = new Map<string, Promise<void>>();
  constructor(private readonly onError: (error: unknown) => void) {}

  run(chat: string, job: () => Promise<void>): Promise<void> {
    const next = (this.tails.get(chat) ?? Promise.resolve()).then(job).catch((error) => this.onError(error));
    this.tails.set(chat, next);
    void next.then(() => { if (this.tails.get(chat) === next) this.tails.delete(chat); });
    return next;
  }
}

/** The same message, moved onto the principal's direct thread; replies still go to the group's chat id. */
export function asDirect(m: Mapped): Mapped {
  const sender = m.message.sender?.id ?? "";
  const id = threadIdFor(m.space.chatId, false, sender);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const content: any = m.message.content;
  const moved = (content?.type === "reply" || content?.type === "reaction") && content.target
    ? { ...content, target: { ...content.target, space: { id } } }
    : content;
  return { space: { id, type: "direct", chatId: m.space.chatId }, message: { ...m.message, content: moved } };
}

/**
 * What a reply looks like on Telegram: the marker removed, and ✅ / ❌ buttons when the reply holds an action for
 * the principal's yes (`heldMark`: one mark or several, handler.ts HELD_ACTION_MARKS) or ends a yes/no question with
 * the marker.
 */
export function replyMarkup(body: string, heldMark: string | readonly string[]): { text: string; markup?: typeof CONFIRM_BUTTONS } {
  const asks = body.includes(YESNO_MARK);
  const text = body.split(YESNO_MARK).join("").trimEnd();
  const marks = typeof heldMark === "string" ? [heldMark] : heldMark;
  return asks || marks.some((m) => m.length > 0 && text.includes(m)) ? { text, markup: CONFIRM_BUTTONS } : { text };
}

function stripBotMention(text: string, username?: string): string {
  if (!username) return text;
  return text.replace(new RegExp(`@${username.replace(/[^A-Za-z0-9_]/g, "")}\\b`, "gi"), "").trim() || text;
}

/** Telegram's reaction set is fixed; an emoji outside it cannot be sent. */
const REACTIONS = new Set(["👍", "👎", "❤", "🔥", "🥰", "👏", "😁", "🤔", "🤯", "😱", "🤬", "😢", "🎉", "🤩", "🙏", "👌", "🕊", "🤡", "🥱", "🥴", "😍", "🐳", "❤‍🔥", "🌚", "🌭", "💯", "🤣", "⚡", "🍌", "🏆", "💔", "🤨", "😐", "🍓", "🍾", "💋", "🖕", "😈", "😴", "😭", "🤓", "👻", "👨‍💻", "👀", "🎃", "🙈", "😇", "😨", "🤝", "✍", "🤗", "🫡", "🎅", "🎄", "☃", "💅", "🤪", "🗿", "🆒", "💘", "🙉", "🦄", "😘", "💊", "🙊", "😎", "👾", "🤷‍♂", "🤷", "🤷‍♀", "😡"]);
/** The emoji as Telegram's reaction list spells it (no variation selector), or undefined when it is not allowed. */
export function normalizeReaction(emoji: string): string | undefined {
  const plain = emoji.replace(/️/g, "");
  return REACTIONS.has(plain) ? plain : undefined;
}

/** Split at paragraph, then line, then word boundaries so no piece passes `max`; each piece keeps its offset. */
/** A reply cut into Telegram-sized pieces, each with its own bold entities (offsets relative to the piece). */
export function textPieces(body: string, rich: boolean): { text: string; entities: { type: string; offset: number; length: number }[] }[] {
  const { value, decorations } = rich ? richText(body) : { value: body, decorations: [] as { range: [number, number] }[] };
  return splitText(value, MAX_TEXT).map((piece) => {
    const end = piece.start + piece.text.length;
    const entities = decorations
      .filter((d) => d.range[0] >= piece.start && d.range[1] <= end)
      .map((d) => ({ type: "bold", offset: d.range[0] - piece.start, length: d.range[1] - d.range[0] }));
    return { text: piece.text, entities };
  });
}

/** Telegram's own limit for one message; HTML is sent whole or not at all, because a cut could fall inside a tag. */
export const MAX_HTML = 4096;

/** Telegram HTML as readable plain text: a link keeps its address, other tags go, and the four entities are decoded. */
export function htmlToPlain(html: string): string {
  return html
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_all, href: string, label: string) => (label.trim() && label.trim() !== href ? `${label} (${href})` : href))
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");
}

export function splitText(text: string, max: number): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  let start = 0;
  while (text.length - start > max) {
    const window = text.slice(start, start + max);
    let cut = window.lastIndexOf("\n\n");
    if (cut < max / 2) cut = window.lastIndexOf("\n");
    if (cut < max / 2) cut = window.lastIndexOf(" ");
    if (cut < max / 2) cut = max;
    out.push({ text: window.slice(0, cut), start });
    start += cut;
    while (start < text.length && /\s/.test(text[start]!)) start++;
  }
  if (start < text.length || !out.length) out.push({ text: text.slice(start), start });
  return out;
}

export interface TelegramClientOptions {
  token: string;
  fetch?: Fetch;
  log?: (event: string, data?: Record<string, unknown>) => void;
  /** The wait between attempts and after a failed poll (tests pass a fast one). */
  sleep?: (ms: number) => Promise<void>;
}

export class TelegramClient {
  private readonly base: string;
  private readonly fileBase: string;
  private readonly fetcher: Fetch;
  private readonly log: (event: string, data?: Record<string, unknown>) => void;
  private readonly sleep: (ms: number) => Promise<void>;
  /** The bot's own username, set by me(); a mention of it is removed from group texts. */
  username?: string;

  constructor(opts: TelegramClientOptions) {
    if (!opts.token) throw new Error(`${TELEGRAM_TOKEN_ENV} is empty`);
    this.base = `https://api.telegram.org/bot${opts.token}`;
    this.fileBase = `https://api.telegram.org/file/bot${opts.token}`;
    this.fetcher = opts.fetch ?? fetch;
    this.log = opts.log ?? (() => {});
    this.sleep = opts.sleep ?? ((ms) => Bun.sleep(ms));
  }

  /**
   * One Bot API call with a JSON body; a reply with ok:false throws a TelegramCallError with Telegram's code and
   * description. Every call opens a fresh connection (keepalive off): on a test Mac (2026-12-05) each stall was a
   * first attempt on a pooled socket that had gone dead (a 15 s sendChatAction hang, a long poll that sat 26 s with
   * texts waiting), and each fresh retry answered in about a second. A new TLS connection costs about 50 ms there.
   * Retries follow the rules at SEND_TIMEOUT_MS. A repeated send after a timeout or reset can post a message Telegram
   * did get but never answered for (the Bot API has no "send once" key); that retry is logged with possibleDuplicate,
   * because a duplicate beats a lost reply. getUpdates is never retried here.
   */
  async call<T = unknown>(method: string, body: Record<string, unknown> = {}, opts: CallOptions = {}): Promise<T> {
    const json = JSON.stringify(body);
    return this.attempt<T>(method, opts, (signal) => this.fetcher(`${this.base}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: json, signal,
      // Never reuse a pooled socket: an idle one can be dead without either end knowing.
      keepalive: false,
    }), (res) => this.result<T>(method, res));
  }

  /** One Bot API call with a file upload (multipart/form-data). `form` builds a fresh body for each attempt. */
  async upload<T = unknown>(method: string, form: () => FormData, opts: CallOptions = {}): Promise<T> {
    return this.attempt<T>(method, { timeoutMs: UPLOAD_TIMEOUT_MS, ...opts },
      (signal) => this.fetcher(`${this.base}/${method}`, { method: "POST", body: form(), signal, keepalive: false }),
      (res) => this.result<T>(method, res));
  }

  /**
   * The retry loop every call, upload and download goes through. `fire` sends one attempt; `read` turns the answer
   * into the result or throws a TelegramCallError. Logs telegram_retry before each retry, telegram_retry_ok when a
   * retry worked, and telegram_call_failed (or telegram_refused for a 4xx) when the call gives up. Never logs a URL.
   */
  private async attempt<T>(method: string, opts: CallOptions, fire: (signal: AbortSignal) => Promise<Response>, read: (res: Response) => Promise<T>): Promise<T> {
    const timeoutMs = opts.timeoutMs ?? SEND_TIMEOUT_MS;
    const tries = method === "getUpdates" ? 1 : 1 + Math.max(0, opts.retries ?? TRANSPORT_RETRIES);
    for (let attempt = 1; ; attempt++) {
      let failure: TelegramCallError;
      try {
        // The timeout covers the whole attempt, the body included: a reply that stops halfway times out too.
        const value = await read(await fire(AbortSignal.timeout(timeoutMs)));
        if (attempt > 1) this.log("telegram_retry_ok", { method, attempts: attempt });
        return value;
      } catch (error) {
        failure = error instanceof TelegramCallError ? error : transportFailure(method, error);
      }
      if (failure.kind === "refused" && opts.ignore?.test(failure.message)) return undefined as T;
      const waitMs = failure.kind === "rate_limited" ? (failure.retryAfter ?? 1) * 1000 : RETRY_BACKOFF_MS * attempt;
      const retryable = failure.kind !== "refused" && !(failure.kind === "rate_limited" && waitMs > RATE_LIMIT_MAX_WAIT_MS);
      const facts = { method, kind: failure.kind, ...(failure.code ? { code: failure.code } : {}), ...(failure.status ? { status: failure.status } : {}), error: failure.message.slice(0, 200) };
      if (!retryable || attempt >= tries) {
        // getUpdates failures are logged by the poll loop, with its backoff.
        if (method !== "getUpdates") this.log(failure.kind === "refused" ? "telegram_refused" : "telegram_call_failed", { ...facts, attempts: attempt });
        throw failure;
      }
      const possibleDuplicate = POSTS.has(method) && (failure.kind === "timeout" || failure.kind === "reset" || failure.kind === "network");
      this.log("telegram_retry", { ...facts, attempt, waitMs, ...(possibleDuplicate ? { possibleDuplicate: true } : {}) });
      await this.sleep(waitMs);
    }
  }

  private async result<T>(method: string, res: Response): Promise<T> {
    // Read the body as text first: a body that stops halfway throws here and counts as a transport failure.
    const raw = await res.text();
    let json: { ok?: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } } | undefined;
    try { json = JSON.parse(raw); } catch { json = undefined; }
    if (json?.ok === true) return json.result as T;
    // The URL carries the token, so an error names only the method, never the URL.
    const status = typeof json?.error_code === "number" ? json.error_code : res.status;
    const description = String(json?.description ?? `HTTP ${res.status}`).slice(0, 200);
    const retryAfter = json?.parameters?.retry_after ?? (status === 429 ? Number(/retry after (\d+)/i.exec(description)?.[1]) || undefined : undefined);
    const kind: FailureKind = status === 429 ? "rate_limited" : status >= 500 ? "server" : "refused";
    throw new TelegramCallError(method, kind, `${status} ${description}`, status, undefined, retryAfter);
  }

  async me(): Promise<{ id: number; username: string }> {
    const me = await this.call<{ id: number; username: string }>("getMe");
    if (typeof me?.id !== "number" || typeof me.username !== "string") throw new Error("telegram getMe returned no bot");
    this.username = me.username;
    return me;
  }

  /**
   * Long-poll forever. An update's offset is confirmed when the caller asks for the next one, so a crash replays it
   * and the conversation store recognizes the duplicate. `onConflict` runs when another program polls this bot
   * (HTTP 409): two bridges must never take the same texts, so the default is to exit.
   * A failed poll (dead connection, network drop, 5xx) is logged with its cause and polled again after a backoff that
   * doubles from 1 s to POLL_BACKOFF_MAX_MS; a 429 waits Telegram's retry_after. The first good poll after failures
   * logs telegram_poll_recovered.
   */
  async *updates(onConflict: () => never = () => process.exit(3)): AsyncGenerator<Update> {
    let offset = 0;
    let backoff = 1_000;
    let failures = 0;
    let failingSince = 0;
    for (;;) {
      let batch: Update[];
      try {
        batch = await this.call<Update[]>("getUpdates", { offset, timeout: POLL_TIMEOUT_S, allowed_updates: ["message", "message_reaction", "callback_query"] }, { timeoutMs: POLL_CLIENT_TIMEOUT_MS });
        if (!Array.isArray(batch)) throw new Error("telegram getUpdates returned no list");
        if (failures) this.log("telegram_poll_recovered", { failures, downMs: Date.now() - failingSince });
        backoff = 1_000;
        failures = 0;
      } catch (e) {
        const err = e instanceof TelegramCallError ? e : undefined;
        if (err?.status === 409 || /getUpdates: 409/.test(String(e))) { this.log("telegram_conflict_exit", { error: String(e).slice(0, 200) }); onConflict(); }
        if (!failures) failingSince = Date.now();
        failures++;
        const waitMs = err?.kind === "rate_limited" && err.retryAfter ? err.retryAfter * 1000 : backoff;
        this.log("telegram_poll_error", { ...(err ? { kind: err.kind } : {}), ...(err?.code ? { code: err.code } : {}), ...(err?.status ? { status: err.status } : {}), error: scrub(String(e)).slice(0, 200), retryMs: waitMs, failures });
        await this.sleep(waitMs);
        backoff = Math.min(backoff * 2, POLL_BACKOFF_MAX_MS);
        continue;
      }
      for (const u of batch) {
        if (typeof u?.update_id !== "number") continue;
        yield u;
        offset = u.update_id + 1;
      }
    }
  }

  /**
   * Send a text, split under Telegram's limit. `rich` turns **bold** into bold entities. `replyMarkup` goes on the
   * last piece, and the first piece quotes `replyToMessageId` when given (a reply to a photo or file shows which one
   * it answers; if that message is gone, it still sends). Returns the last piece's id.
   */
  async sendText(chatId: string, body: string, rich: boolean, replyMarkup?: Record<string, unknown>, replyToMessageId?: number): Promise<{ id: string; timestamp: Date }> {
    return this.replaceText(chatId, undefined, body, rich, replyMarkup, replyToMessageId);
  }

  /**
   * Relay+ phrase doors: a text in Telegram's HTML (bold, links, code), with link previews off. It goes as one
   * message. When Telegram refuses it (HTML it cannot read, or more than one message holds), the same words go as
   * plain text instead, split as usual, and `telegram_html_refused` is logged: a plain reply beats none.
   */
  async sendHtml(chatId: string, html: string): Promise<{ id: string; timestamp: Date }> {
    if (html.length <= MAX_HTML) {
      try {
        const sent = await this.call<{ message_id: number; date: number }>("sendMessage", { chat_id: chatId, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        if (typeof sent?.message_id !== "number") throw new Error("telegram sendMessage returned no message");
        return { id: `${chatId}:${sent.message_id}`, timestamp: at(sent.date) };
      } catch (error) {
        if (!(error instanceof TelegramCallError) || error.kind !== "refused") throw error;
        this.log("telegram_html_refused", { error: error.message.slice(0, 160) });
      }
    } else this.log("telegram_html_refused", { error: `${html.length} characters is more than one message holds` });
    return this.sendText(chatId, htmlToPlain(html), false);
  }

  /**
   * Relay+ (ISC-25): the finished reply over a streamed message. The first piece is written into `messageId` with
   * editMessageText (or sent, when there is none); further pieces are sent after it. Same splitting, bold and
   * buttons-on-the-last-piece rules as sendText. Returns the last piece's id.
   */
  async replaceText(chatId: string, messageId: number | undefined, body: string, rich: boolean, replyMarkup?: Record<string, unknown>, replyToMessageId?: number): Promise<{ id: string; timestamp: Date }> {
    const pieces = textPieces(body, rich);
    let last: { message_id: number; date: number } | undefined;
    for (const [i, piece] of pieces.entries()) {
      const markup = i === pieces.length - 1 && replyMarkup ? { reply_markup: replyMarkup } : {};
      if (i === 0 && messageId !== undefined) {
        await this.editText(chatId, messageId, piece.text, piece.entities, markup.reply_markup);
        last = { message_id: messageId, date: Math.floor(Date.now() / 1000) };
        continue;
      }
      const quote = i === 0 && replyToMessageId ? { reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: true } } : {};
      last = await this.call("sendMessage", { chat_id: chatId, text: piece.text, link_preview_options: { is_disabled: true }, ...(piece.entities.length ? { entities: piece.entities } : {}), ...quote, ...markup });
    }
    if (typeof last?.message_id !== "number") throw new Error("telegram sendMessage returned no message");
    return { id: `${chatId}:${last.message_id}`, timestamp: at(last.date) };
  }

  /**
   * Relay+ (ISC-22): rewrite one of the bot's messages, through call() (retries and timeouts as for a send).
   * "message is not modified" means it already says this (a retried edit that landed the first time): not an error.
   */
  async editText(chatId: string, messageId: number, text: string, entities: { type: string; offset: number; length: number }[] = [], replyMarkup?: Record<string, unknown>): Promise<void> {
    await this.call("editMessageText", { chat_id: chatId, message_id: messageId, text, link_preview_options: { is_disabled: true }, ...(entities.length ? { entities } : {}), ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }, { ignore: /message is not modified/i });
  }

  /** Relay+ (ISC-22): delete one of the bot's messages (a streamed placeholder whose reply had no text). */
  async deleteMessage(chatId: string, messageId: number): Promise<void> {
    await this.call("deleteMessage", { chat_id: chatId, message_id: messageId });
  }

  /** Send a file as a photo (`sendPhoto`) or a voice note (`sendVoice`), with the upload timeout and one retry. */
  async sendFile(method: "sendPhoto" | "sendVoice", chatId: string, bytes: Uint8Array, name: string, mimeType: string): Promise<{ id: string; timestamp: Date }> {
    const form = () => {
      const f = new FormData();
      f.append("chat_id", chatId);
      f.append(method === "sendPhoto" ? "photo" : "voice", new Blob([bytes], { type: mimeType }), name);
      return f;
    };
    const sent = await this.upload<{ message_id: number; date: number }>(method, form);
    if (typeof sent?.message_id !== "number") throw new Error(`telegram ${method} returned no message`);
    return { id: `${chatId}:${sent.message_id}`, timestamp: at(sent.date) };
  }

  typing(chatId: string, state: "start" | "stop"): Promise<unknown> {
    // Telegram's typing indicator lasts about 5 seconds and has no explicit stop; the handler refreshes it.
    // One short attempt; a failure is logged by call() (telegram_call_failed) and never thrown.
    if (state === "stop") return Promise.resolve();
    return this.call("sendChatAction", { chat_id: chatId, action: "typing" }, { timeoutMs: TYPING_TIMEOUT_MS, retries: 0 }).catch(() => undefined);
  }

  /** React to `<chat id>:<message id>` with one emoji from Telegram's reaction set; throws when it is not in the set. */
  async react(messageRef: string, emoji: string, opts: CallOptions = {}): Promise<void> {
    const [chatId, messageId] = messageRef.split(":");
    const e = normalizeReaction(emoji);
    if (!e || !chatId || !messageId) throw new Error("react unavailable");
    await this.call("setMessageReaction", { chat_id: chatId, message_id: Number(messageId), reaction: [{ type: "emoji", emoji: e }] }, opts);
  }

  /**
   * Bytes come only from Telegram's own file endpoint, never from a URL a message names. The file fetch uses a fresh
   * connection, DOWNLOAD_TIMEOUT_MS per attempt, and the same one retry as a call (a dead pooled socket lost voice
   * notes on 5 Dec).
   */
  async download(fileId: string): Promise<Uint8Array> {
    const f = await this.call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId });
    if (!f?.file_path) throw new Error("telegram getFile returned no path");
    if ((f.file_size ?? 0) > MAX_DOWNLOAD_BYTES) throw new Error("attachment over 20 MB");
    const url = `${this.fileBase}/${f.file_path}`;
    const buf = await this.attempt<ArrayBuffer>("file download", { timeoutMs: DOWNLOAD_TIMEOUT_MS },
      (signal) => this.fetcher(url, { signal, keepalive: false }),
      async (res) => {
        if (!res.ok) throw new TelegramCallError("file download", res.status === 429 ? "rate_limited" : res.status >= 500 ? "server" : "refused", `${res.status} attachment download`, res.status);
        return res.arrayBuffer();
      });
    if (buf.byteLength > MAX_DOWNLOAD_BYTES) throw new Error("attachment over 20 MB");
    return new Uint8Array(buf);
  }
}

/** The people who wrote to the bot in a batch of updates, as `tg:<id>` handles with the name Telegram shows for them. */
export function sendersOf(updates: readonly Update[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const u of updates) {
    const from = u?.message?.from;
    if (typeof from?.id !== "number" || from.is_bot) continue;
    out.set(handleFor(from.id), [from.first_name, from.last_name, from.username ? `@${from.username}` : ""].filter(s => typeof s === "string" && s).join(" "));
  }
  return out;
}

// Setup helper: `bun --env-file ~/.claude/.env LIFEOS/RELAY/bridge/telegram.ts ids` prints the handle of everyone who
// has written to the bot, so the principal can copy their own `tg:<id>` into allowFrom. It reads pending updates
// without confirming them, so the bridge still receives those messages later. Run it while the bridge is stopped:
// Telegram lets one program poll a bot at a time.
if (import.meta.main) {
  if (process.argv[2] !== "ids") {
    console.error("usage: bun --env-file ~/.claude/.env LIFEOS/RELAY/bridge/telegram.ts ids");
    process.exit(2);
  }
  const token = process.env[TELEGRAM_TOKEN_ENV] ?? "";
  if (!token) {
    console.error(`${TELEGRAM_TOKEN_ENV} is not set. Put it in the install .env and pass that file with --env-file.`);
    process.exit(1);
  }
  try {
    const tg = new TelegramClient({ token });
    const me = await tg.me();
    const senders = sendersOf(await tg.call<Update[]>("getUpdates", { timeout: 0, allowed_updates: ["message"] }));
    console.log(`bot: @${me.username}`);
    if (!senders.size) console.log("No messages yet. Send the bot any text from your own Telegram account, then run this again.");
    for (const [handle, name] of senders) console.log(`${handle}  ${name}`);
  } catch (e) {
    const why = String(e instanceof Error ? e.message : e);
    console.error(/: 409 /.test(why) ? "Another program is polling this bot (is the bridge running?). Stop it and run this again." : why);
    process.exit(1);
  }
}
