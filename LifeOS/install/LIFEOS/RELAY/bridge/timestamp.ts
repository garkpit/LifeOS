/**
 * timestamp.ts — Relay+ Phase 3: the time lines (ISC-37–39). Ported from garkpit/Relayer packages/core/src/timestamp.ts
 * (MIT, © 2026 garkpit) with tabs as spaces and "Relayer" read as "the bridge"; TimeLog (the last-message and
 * last-reply times, kept so a restart does not lose them) is new.
 *
 * Puts the time on every message before the assistant sees it.
 *
 * An assistant has no clock: without this, two messages twenty seconds apart and two messages twenty days
 * apart look the same to it. So the bridge adds one line, in square brackets, above what the person wrote:
 * when it was sent, in the computer's own time zone, and how long that was after their previous message.
 * The gap is worked out here rather than left to the assistant, because subtracting dates is exactly the
 * kind of thing it gets wrong.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const UNITS: ReadonlyArray<readonly [name: string, seconds: number]> = [
  ['year', 365 * 86_400],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
  ['second', 1]
];

/** A length of time in words, to its two largest parts: "20 seconds", "3 hours 12 minutes", "2 years 40 days". */
export function describeGap(ms: number): string {
  let left = Math.max(0, Math.round(ms / 1000));
  if (left === 0) return 'less than a second';
  const parts: string[] = [];
  for (const [name, size] of UNITS) {
    const n = Math.floor(left / size);
    if (n === 0) {
      // Stop at the first gap once something is said: "2 days 0 hours 5 minutes" reads as "2 days".
      if (parts.length > 0) break;
      continue;
    }
    parts.push(`${n} ${name}${n === 1 ? '' : 's'}`);
    left -= n * size;
    if (parts.length === 2) break;
  }
  return parts.join(' ');
}

/** The time zone of this computer, e.g. "Europe/London". */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * A moment written out in full for a given zone: "Thursday 3 December 2026 at 07:41:20 (UTC+00:00, Europe/London)".
 * Built from the parts, because the punctuation and the short zone names ("GMT", "BST", "GMT+1") differ from one
 * JavaScript runtime to the next; the offset from UTC is the same everywhere.
 */
export function describeMoment(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '';
  const offset = /([+-]\d\d:\d\d)/.exec(part('timeZoneName'))?.[1] ?? '+00:00';
  return `${part('weekday')} ${part('day')} ${part('month')} ${part('year')} at ${part('hour')}:${part('minute')}:${part('second')} (UTC${offset}, ${timeZone})`;
}

export interface StampFacts {
  /** When the channel says the message was sent. */
  readonly sentAt: Date;
  /** When the person's previous message in this conversation was sent, or null if none is known. */
  readonly previousAt: Date | null;
  /** When the bridge received it. Mentioned only when it arrived a minute or more after it was sent. */
  readonly receivedAt: Date;
  /** When the bridge sent the assistant's latest reply in this conversation, if one is on record. */
  readonly lastReplyAt?: Date | null;
  readonly timeZone: string;
}

/** Messages that arrive this long after they were sent are said to have been delayed. */
const LATE_MS = 60_000;

/** The one line the bridge puts above a message. */
export function stampLine(facts: StampFacts): string {
  const parts = [`Sent ${describeMoment(facts.sentAt, facts.timeZone)}.`];
  if (facts.previousAt === null) parts.push('No earlier message from this person is on record here.');
  else if (facts.sentAt.getTime() >= facts.previousAt.getTime()) parts.push(`Their previous message here was sent ${describeGap(facts.sentAt.getTime() - facts.previousAt.getTime())} earlier.`);
  if (facts.lastReplyAt && facts.sentAt.getTime() >= facts.lastReplyAt.getTime()) parts.push(`Your last reply here was sent ${describeGap(facts.sentAt.getTime() - facts.lastReplyAt.getTime())} before this message.`);
  const late = facts.receivedAt.getTime() - facts.sentAt.getTime();
  if (late >= LATE_MS) parts.push(`It was delayed on the way and arrived ${describeGap(late)} after it was sent.`);
  return `[${parts.join(' ')}]`;
}

/** The message as the assistant gets it: the stamp line, a blank line, then exactly what the person wrote. */
export function stampMessage(text: string, facts: StampFacts): string {
  return `${stampLine(facts)}\n\n${text}`;
}

const STAMPED = /^\[Sent [^\]\n]*\]\n\n/;

/** Splits a stamped message back into its stamp line and what the person wrote. An unstamped message comes back whole. */
export function splitStamp(text: string): { stamp: string | null; text: string } {
  const found = STAMPED.exec(text);
  return found ? { stamp: found[0].trimEnd(), text: text.slice(found[0].length) } : { stamp: null, text };
}

/**
 * A moment written short, for the top of a reply read on a phone: "Thu 3 Dec 2026, 07:41:29 (UTC+00:00)".
 * Built from the parts for the same reason as `describeMoment`.
 */
export function describeMomentShort(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '';
  const offset = /([+-]\d\d:\d\d)/.exec(part('timeZoneName'))?.[1] ?? '+00:00';
  return `${part('weekday')} ${part('day')} ${part('month')} ${part('year')}, ${part('hour')}:${part('minute')}:${part('second')} (UTC${offset})`;
}

/** The one line the bridge puts above a reply: when it was sent. */
export function replyStampLine(at: Date, timeZone: string): string {
  return `[${describeMomentShort(at, timeZone)}]`;
}

/** The reply as the person gets it: the time line, a blank line, then exactly what the assistant wrote. */
export function stampReply(text: string, at: Date, timeZone: string): string {
  return `${replyStampLine(at, timeZone)}\n\n${text}`;
}

const REPLY_STAMPED = /^\[\w{3} \d{1,2} \w{3,4} \d{4}, \d\d:\d\d:\d\d \(UTC[+-]\d\d:\d\d\)\]\n\n/;

/** Splits a stamped reply back into its time line and what the assistant wrote. An unstamped reply comes back whole. */
export function splitReplyStamp(text: string): { stamp: string | null; text: string } {
  const found = REPLY_STAMPED.exec(text);
  return found ? { stamp: found[0].trimEnd(), text: text.slice(found[0].length) } : { stamp: null, text };
}

/** When each conversation last heard from the principal and last answered, kept in the bridge's state (0600). */
export interface TimeEntry { lastMessageAt?: string; lastReplyAt?: string }
export class TimeLog {
  constructor(private readonly path: string) {}
  private read(): Record<string, TimeEntry> {
    try { return existsSync(this.path) ? JSON.parse(readFileSync(this.path, "utf8")) as Record<string, TimeEntry> : {}; } catch { return {}; }
  }
  private update(key: string, patch: TimeEntry): void {
    const all = this.read();
    all[key] = { ...all[key], ...patch };
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
  get(key: string): { lastMessageAt: Date | null; lastReplyAt: Date | null } {
    const e = this.read()[key] ?? {};
    const date = (s?: string) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s) : null);
    return { lastMessageAt: date(e.lastMessageAt), lastReplyAt: date(e.lastReplyAt) };
  }
  messageAt(key: string, at: Date): void { this.update(key, { lastMessageAt: at.toISOString() }); }
  repliedAt(key: string, at: Date): void { this.update(key, { lastReplyAt: at.toISOString() }); }
}

/** Relay+ (ISC-37): the prompt under its time line when `on`; the message time is remembered either way. */
export function stampInboundWith(log: TimeLog, key: string, prompt: string, sentAt: Date, receivedAt: Date, on: boolean, timeZone = localTimeZone()): string {
  const before = log.get(key);
  log.messageAt(key, sentAt);
  if (!on) return prompt;
  return stampMessage(prompt, { sentAt, previousAt: before.lastMessageAt, receivedAt, lastReplyAt: before.lastReplyAt, timeZone });
}

/** Relay+ (ISC-38): a reply's time line when `on`; the reply time is remembered either way. */
export function replyLineWith(log: TimeLog, key: string, at: Date, on: boolean, timeZone = localTimeZone()): string | undefined {
  log.repliedAt(key, at);
  return on ? replyStampLine(at, timeZone) : undefined;
}
