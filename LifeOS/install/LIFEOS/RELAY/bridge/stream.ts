/**
 * stream.ts — Relay+ Phase 2: a reply that streams in (ISC-23–27).
 *
 * The first visible text sends a message; later text edits it, at most once a second, with a " ▌" cursor. A 429
 * holds edits until its retry_after has passed. When the turn ends the finished reply is written over the streamed
 * message (the transport splits a long one and puts held-action buttons on the last piece); a turn that fails or is
 * stopped ends with a final edit that has no cursor and a short note. Tags the bridge acts on ([[IMG:…]],
 * [[VOICE]], the SPOKEN: line, the yes/no marker) never show mid-stream, even split across deltas.
 *
 * Transport-free: index.ts supplies the Telegram calls. The text handed to preview() is already redacted
 * (handler.ts withOutboundRedaction), the same rule every outbound text follows.
 */
import { YESNO_MARK } from "./tapback.ts";

export const STREAM_CURSOR = " ▌";
/** Telegram allows about one edit a second per chat before it answers 429. */
export const EDIT_EVERY_MS = 1_000;
/** A streamed preview stops growing near Telegram's 4 096-character limit; the final reply is split properly. */
export const PREVIEW_MAX = 3_900;

/** What may be shown of a reply still being written: tags the bridge acts on, whole or partial, are held back. */
export function visibleText(raw: string): string {
  let t = raw.replace(/\[\[IMG:[^\]\n]*\]\]/g, "").replace(/\[\[VOICE\]\]/g, "");
  // The SPOKEN: line is always last (voice.ts); from it on, nothing is shown.
  const spoken = t.search(/^[ \t]*[*_]*SPOKEN:/im);
  if (spoken >= 0) t = t.slice(0, spoken);
  // An opened tag that has not closed yet, or a lone "[" that may become one.
  const open = t.lastIndexOf("[[");
  if (open >= 0 && t.indexOf("]]", open) < 0) t = t.slice(0, open);
  t = t.replace(/\[$/, "");
  t = t.split(YESNO_MARK).join("");
  const mark = t.lastIndexOf(YESNO_MARK[0]!);
  if (mark >= 0 && t.indexOf(YESNO_MARK.at(-1)!, mark) < 0) t = t.slice(0, mark);
  // A last line that could still turn into "SPOKEN:" waits for its next characters.
  const nl = t.lastIndexOf("\n");
  const bare = t.slice(nl + 1).replace(/^[ \t]*[*_]*/, "").toUpperCase();
  if (bare && "SPOKEN:".startsWith(bare)) t = t.slice(0, nl + 1);
  return t.trimEnd();
}

/** Telegram's wait, in seconds, from a 429 refusal ("telegram editMessageText: 429 Too Many Requests: retry after 7"). */
export function retryAfterSeconds(error: unknown): number | undefined {
  const s = String((error as Error)?.message ?? error);
  if (!/\b429\b/.test(s)) return undefined;
  const n = Number(/retry after (\d+)/i.exec(s)?.[1] ?? /retry_after\D*(\d+)/i.exec(s)?.[1]);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export interface StreamDeps {
  /** Sends the first streamed text; resolves to its message id. */
  send: (text: string) => Promise<number>;
  edit: (messageId: number, text: string) => Promise<void>;
  remove: (messageId: number) => Promise<void>;
  /** Writes the finished reply over the streamed message, sending any further pieces; resolves to the last piece. */
  complete: (messageId: number, body: string) => Promise<{ id: string; timestamp?: Date }>;
  /** A line that sits on top of the message from the first edit on (the reply time line, Phase 3). */
  header?: string | (() => string | undefined);
  everyMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  log?: (event: string, data?: Record<string, unknown>) => void;
  /** The id the conversation store keeps for a message (Telegram: "<chat>:<message>"). */
  ref?: (messageId: number) => string;
}

export interface ReplyStreamLike {
  /** The reply so far: the text of the assistant message being written now. */
  preview(text: string): void;
  /** Whether a streamed message is on the phone (the final reply then replaces it instead of being sent). */
  started(): boolean;
  readonly closed: boolean;
  /** The finished reply, over the streamed message. Undefined when nothing was streamed, so the caller sends it. */
  finish(body: string): Promise<{ id: string; timestamp?: Date } | undefined>;
  /** A turn that failed or stopped: what was shown, no cursor, and the note. Undefined when nothing was streamed. */
  fail(note: string): Promise<{ id: string; timestamp?: Date } | undefined>;
}

export class ReplyStream implements ReplyStreamLike {
  private raw = "";
  private shown = "";
  private messageId: number | undefined;
  private lastEditAt = Number.NEGATIVE_INFINITY;
  private blockedUntil = 0;
  private timer: unknown;
  private inflight: Promise<void> = Promise.resolve();
  private done = false;
  private readonly every: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly d: StreamDeps) {
    this.every = d.everyMs ?? EDIT_EVERY_MS;
    this.now = d.now ?? Date.now;
    this.sleep = d.sleep ?? ((ms) => Bun.sleep(ms));
    this.setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = d.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  get closed(): boolean { return this.done; }
  started(): boolean { return this.messageId !== undefined; }

  /** The header, worked out once, when the first text is about to go out (a reply's time line is when it appeared). */
  private head: string | undefined | null = null;
  private header(): string | undefined {
    if (this.head === null) this.head = typeof this.d.header === "function" ? this.d.header() : this.d.header;
    return this.head;
  }

  preview(text: string): void {
    if (this.done) return;
    this.raw = text;
    this.schedule();
  }

  private compose(visible: string, cursor: boolean): string {
    const body = visible.length > PREVIEW_MAX ? `${visible.slice(0, PREVIEW_MAX).replace(/\s+\S*$/, "")} …` : visible;
    const head = this.header();
    return `${head ? `${head}\n\n` : ""}${body}${cursor ? STREAM_CURSOR : ""}`;
  }

  private schedule(): void {
    if (this.timer !== undefined || this.done || !visibleText(this.raw)) return;
    const t = this.now();
    // The first text goes out at once; later ones wait for the edit spacing, and everything waits out a 429.
    const wait = Math.max(0, this.blockedUntil - t, this.messageId === undefined ? 0 : this.lastEditAt + this.every - t);
    this.timer = this.setTimer(() => {
      this.timer = undefined;
      this.inflight = this.inflight.then(() => this.flush());
    }, wait);
  }

  private async flush(): Promise<void> {
    if (this.done) return;
    const text = this.compose(visibleText(this.raw), true);
    if (text !== this.shown) {
      try {
        if (this.messageId === undefined) {
          this.messageId = await this.d.send(text);
          this.d.log?.("stream_first_edit", { chars: text.length });
        } else {
          await this.d.edit(this.messageId, text);
        }
        this.shown = text;
      } catch (error) {
        const wait = retryAfterSeconds(error);
        if (wait !== undefined) { this.blockedUntil = this.now() + wait * 1000; this.d.log?.("stream_rate_limited", { retryAfter: wait }); }
        else this.d.log?.("stream_edit_failed", { error: String((error as Error)?.message ?? error).slice(0, 120) });
      }
      this.lastEditAt = this.now();
    }
    // More text may have arrived while that call was out.
    if (!this.done && this.compose(visibleText(this.raw), true) !== this.shown) this.schedule();
  }

  /** Stop streaming: no more edits are scheduled, the one in flight lands, and any 429 wait is honoured. */
  private async close(): Promise<void> {
    this.done = true;
    if (this.timer !== undefined) { this.clearTimer(this.timer); this.timer = undefined; }
    await this.inflight;
    const wait = this.blockedUntil - this.now();
    if (wait > 0) await this.sleep(wait);
  }

  /** One final call; a 429 on it is waited out and tried again, so the last edit always lands when it can. */
  private async final<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try { return await call(); }
      catch (error) {
        const wait = retryAfterSeconds(error);
        if (wait === undefined || attempt >= 3) throw error;
        this.d.log?.("stream_rate_limited", { retryAfter: wait, final: true });
        await this.sleep(wait * 1000);
      }
    }
  }

  async finish(body: string): Promise<{ id: string; timestamp?: Date } | undefined> {
    await this.close();
    const id = this.messageId;
    if (id === undefined) return undefined;
    // A reply with no text left (an image-only answer): the placeholder goes.
    if (!body.trim()) { await this.final(() => this.d.remove(id)).catch(() => {}); this.d.log?.("stream_placeholder_removed"); return undefined; }
    const head = this.header();
    const sent = await this.final(() => this.d.complete(id, head ? `${head}\n\n${body}` : body));
    this.d.log?.("stream_finished", { chars: body.length });
    return sent;
  }

  async fail(note: string): Promise<{ id: string; timestamp?: Date } | undefined> {
    await this.close();
    const id = this.messageId;
    if (id === undefined) return undefined;
    const shown = visibleText(this.raw);
    const text = `${this.compose(shown, false)}${shown ? "\n\n" : ""}${note}`;
    await this.final(() => this.d.edit(id, text));
    this.d.log?.("stream_failed_final");
    return { id: this.d.ref ? this.d.ref(id) : String(id) };
  }
}
