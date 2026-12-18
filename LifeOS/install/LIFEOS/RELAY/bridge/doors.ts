/**
 * doors.ts — Relay+ phrase doors: your own commands, answered by the bridge before the assistant is asked.
 *
 * A door is a program on this computer that takes some of the principal's Telegram messages for itself: an idea
 * catcher, a notes inbox, a status command. The list lives in `LIFEOS/USER/RELAY/state/doors.json`. With no file, or
 * an empty list, nothing here runs and every message goes to the assistant as before.
 *
 * For each message from the principal (typed text, or the transcript of a voice note) the bridge walks the list in
 * order. A door with a `match` pattern is skipped unless the pattern matches, so other messages never start a
 * program. A door that runs gets the message on its standard input and answers with its exit code:
 *
 *   exit 3      "not mine": the next door is tried, and after the last one the assistant gets the message
 *   exit 0      standard output is JSON `{ "reply": "...", "html": true|false }`; the bridge sends `reply` and the
 *               assistant is never asked. An empty `reply` means the door has already answered in its own way.
 *   otherwise   (any other exit code, no answer in time, output that is not that JSON) the door failed: the bridge
 *               tells the principal so in one line, and the message is passed to nothing else.
 *
 * The program is started directly from the list of words in `command`, never through a shell, with these added:
 * `--source telegram|telegram-voice --message-id <n>` and, when the message is a reply to another message,
 * `--reply-to <n>`. The text of the message replied to, when Telegram sent it, is in the environment as
 * RELAY_DOOR_REPLY_TEXT (RELAY_DOOR_REPLY_FROM_BOT is 1 when the bot wrote it), without the time line the bridge
 * puts above its own messages. The program starts in the state folder, with the bridge's own environment, in a
 * process group of its own: when it runs out of time the bridge stops it together with every program it started,
 * so nothing it began can finish after the principal was told it failed.
 *
 * Security. A door is a fixed command chosen by the owner of this computer, so it runs outside the texting guard:
 * nothing it does is held for a yes. That is why the list is kept in the bridge's state folder, which the guard
 * already refuses to let a texting session write (hooks/lib/texting-guard-core.ts), and why the file is refused
 * unless it is a plain file owned by this user that no one else can write. The guard does not watch the programs
 * the doors run: point a door only at a program you would trust in a scheduled job.
 */
import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { splitReplyStamp } from "./timestamp.ts";

export const DOORS_FILE = "doors.json";
export const DEFAULT_TIMEOUT_MS = 45_000;
export const MAX_TIMEOUT_MS = 600_000;
/** The exit code a door uses to say "this message is not for me". */
export const NOT_MINE = 3;
/** A door's answer is a short text for a phone; more than this is a fault, not a reply. */
export const MAX_OUTPUT_BYTES = 1_000_000;
const MATCH_FLAGS = /^[imsu]*$/;
const DOOR_KEYS = new Set(["name", "match", "flags", "command", "timeoutMs", "repliesOnly"]);

type Log = (event: string, data?: Record<string, unknown>) => void;

export interface Door {
  name: string;
  /** The cheap first look. Absent, the door is asked about every message. */
  match?: RegExp;
  /** The program and its arguments, `~` and `$HOME` already expanded. */
  command: string[];
  timeoutMs: number;
  /** Run only for a message that is a reply to another message. */
  repliesOnly: boolean;
}

/** `~`, `~/…`, `$HOME` and `${HOME}` in one word of a command. Nothing else is expanded: there is no shell. */
export function expandHome(word: string, home: string): string {
  const tilde = word === "~" ? home : word.startsWith("~/") ? join(home, word.slice(2)) : word;
  return tilde.replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, home);
}

/** The door list from parsed JSON, or the first thing wrong with it, said so that the owner can fix it. */
export function parseDoors(raw: unknown, home = homedir()): { doors: Door[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "the file must hold a JSON list of doors: [ { \"name\": …, \"command\": [ … ] } ]" };
  const doors: Door[] = [];
  for (const [i, entry] of raw.entries()) {
    const at = `door ${i + 1}`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { error: `${at} must be an object with "name" and "command"` };
    const e = entry as Record<string, unknown>;
    const name = typeof e.name === "string" ? e.name.trim() : "";
    if (!name) return { error: `${at} needs a "name" (a short word for the log and for the failure message)` };
    const who = `${at} ("${name}")`;
    const unknown = Object.keys(e).find((k) => !DOOR_KEYS.has(k) && !k.startsWith("_"));
    if (unknown) return { error: `${who} has a key this version does not know: "${unknown}" (known: ${[...DOOR_KEYS].join(", ")}; a key starting with _ is a note)` };
    if (doors.some((d) => d.name === name)) return { error: `${who}: another door already has that name` };
    if (!Array.isArray(e.command) || !e.command.length || !e.command.every((w) => typeof w === "string" && w.length > 0)) return { error: `${who}: "command" must be a list of words, the program first, for example ["bun", "~/bin/my-door.ts"]` };
    let match: RegExp | undefined;
    if (e.match !== undefined) {
      const flags = e.flags === undefined ? "" : e.flags;
      if (typeof e.match !== "string" || !e.match) return { error: `${who}: "match" must be a regular expression written as a string` };
      if (typeof flags !== "string" || !MATCH_FLAGS.test(flags)) return { error: `${who}: "flags" may hold only the letters i, m, s and u` };
      try { match = new RegExp(e.match, flags); } catch (err) { return { error: `${who}: "match" is not a valid regular expression (${String((err as Error).message).slice(0, 120)})` }; }
    } else if (e.flags !== undefined) return { error: `${who}: "flags" is set but there is no "match" for it to apply to` };
    const timeoutMs = e.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : e.timeoutMs;
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > MAX_TIMEOUT_MS) return { error: `${who}: "timeoutMs" must be a number of milliseconds from 100 to ${MAX_TIMEOUT_MS}` };
    if (e.repliesOnly !== undefined && typeof e.repliesOnly !== "boolean") return { error: `${who}: "repliesOnly" must be true or false` };
    doors.push({ name, ...(match ? { match } : {}), command: (e.command as string[]).map((w) => expandHome(w, home)), timeoutMs, repliesOnly: e.repliesOnly === true });
  }
  return { doors };
}

/** Why a doors file may not be used, or undefined when it may: a plain file, owned by this user, that no one else can write (macOS and Linux). */
export function refusedFile(path: string): string | undefined {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) return "it is a link to another file; keep the real file here, where a texting session cannot change it";
  if (!st.isFile()) return "it is not a plain file";
  if (process.platform === "win32") return undefined; // no owner or mode bits to read there; the folder's own protection stands
  const uid = process.getuid?.();
  if (uid !== undefined && st.uid !== uid) return "it belongs to another user";
  if (st.mode & 0o022) return "other users can write it (run: chmod 600 on the file)";
  return undefined;
}

/** Reads a doors file now. `off` is the normal state of a computer with no doors. */
export function readDoors(path: string, home = homedir()): { doors: Door[]; off?: true } | { error: string } {
  let refused: string | undefined;
  try { refused = refusedFile(path); } catch (e) {
    return (e as { code?: string }).code === "ENOENT" ? { doors: [], off: true } : { error: `it could not be read (${String((e as Error).message).slice(0, 120)})` };
  }
  if (refused) return { error: refused };
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(path, "utf8")); } catch (e) { return { error: `it is not valid JSON (${String((e as Error).message).slice(0, 120)})` }; }
  return parseDoors(raw, home);
}

/**
 * The bridge's view of the doors file. It is looked at again for every message (one stat call), and read again only
 * when it has changed, so an edit is live at the next message with no restart. A file that is wrong turns the doors
 * off and is logged once per change (`doors_config_invalid`); the bridge carries on without them.
 */
export class DoorBook {
  private stamp = "";
  private current: Door[] = [];
  constructor(private readonly path: string, private readonly log: Log, private readonly home = homedir()) {}

  doors(): Door[] {
    let stamp: string;
    try { const st = lstatSync(this.path); stamp = `${st.mtimeMs}:${st.size}:${st.mode}:${st.uid}:${st.ino}`; }
    catch { stamp = "absent"; }
    if (stamp === this.stamp) return this.current;
    this.stamp = stamp;
    const read = readDoors(this.path, this.home);
    if ("error" in read) { this.current = []; this.log("doors_config_invalid", { error: read.error }); return this.current; }
    this.current = read.doors;
    this.log("doors_loaded", { count: read.doors.length, names: read.doors.map((d) => d.name) });
    return this.current;
  }
}

export interface DoorInput {
  /** The message as typed, or a voice note's transcript, word for word. */
  text: string;
  /** What the door is told the message came in as: "telegram" or "telegram-voice". */
  source: string;
  /** The message's number in its chat. */
  messageId: string;
  /** The number of the message this one replies to, when it is a reply. */
  replyTo?: string;
  /** What the replied-to message said, when the transport knows. */
  replyText?: string;
  replyFromBot?: boolean;
}

/** A Telegram message as the bridge's handler describes it to the doors: ids as "<chat>:<message number>". */
export interface TelegramDoorMessage { text: string; voice: boolean; messageId: string; replyTo?: string; replyText?: string; replyFromBot?: boolean }

/**
 * A Telegram message as a door is told about it: bare message numbers, and the replied-to message's text without
 * the time line. The bridge puts that line ("[Fri 18 Dec 2026, 08:10:37 (UTC+00:00)]", then a blank line) above
 * what it sends, door replies included, and Telegram hands it back as part of the replied-to text. A door has to
 * see its own earlier reply exactly as it wrote it, or it cannot recognise a swipe-reply to it.
 */
export function telegramDoorInput(m: TelegramDoorMessage): DoorInput {
  const numberOf = (ref: string): string => ref.split(":").pop() ?? ref;
  return {
    text: m.text, source: m.voice ? "telegram-voice" : "telegram", messageId: numberOf(m.messageId),
    ...(m.replyTo ? { replyTo: numberOf(m.replyTo) } : {}),
    ...(m.replyText !== undefined ? { replyText: splitReplyStamp(m.replyText).text } : {}),
    ...(m.replyFromBot !== undefined ? { replyFromBot: m.replyFromBot } : {}),
  };
}

export type DoorOutcome =
  | { kind: "none" }
  | { kind: "answered"; door: string; reply: string; html: boolean }
  | { kind: "failed"; door: string; reason: string };

export interface RunOptions {
  log: Log;
  /** Called once, just before the first program starts (the bridge shows "typing…"). */
  onStart?: () => void;
  env?: Record<string, string | undefined>;
  /**
   * The folder the programs start in. The bridge passes its state folder, where the doors file lives: only the owner
   * can write there and a texting session cannot, so nothing can leave a `.env` or a config file there for a door's
   * runtime to pick up (bun, for one, loads a `.env` from the folder it starts in). Absent, the caller's own folder.
   */
  cwd?: string;
}

/** The one line the principal gets when a door fails. Their message is still in the chat; nothing else was given it. */
export function failureLine(door: string, reason: string): string {
  return `⚠️ The "${door}" door did not work (${reason}), so your message was not passed on to anything else. It is still here in the chat: send it again, or say it another way.`;
}

async function readCapped(stream: ReadableStream<Uint8Array>, max: number): Promise<{ text: string; over: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0, over = false;
  for await (const chunk of stream) {
    if (over) continue; // keep draining so the program never blocks on a full pipe
    size += chunk.byteLength;
    if (size > max) { over = true; continue; }
    chunks.push(chunk);
  }
  return { text: Buffer.concat(chunks).toString("utf8"), over };
}

/** A door's standard output as its answer, or undefined when it is not `{ "reply": string, "html"?: boolean }`. */
export function parseAnswer(stdout: string): { reply: string; html: boolean } | undefined {
  const whole = stdout.trim();
  // A tool may print progress lines first; its last line is then the answer.
  for (const candidate of [whole, whole.split("\n").pop() ?? ""]) {
    let j: unknown;
    try { j = JSON.parse(candidate); } catch { continue; }
    if (!j || typeof j !== "object" || Array.isArray(j)) continue;
    const a = j as { reply?: unknown; html?: unknown };
    if (typeof a.reply !== "string" || (a.html !== undefined && typeof a.html !== "boolean")) continue;
    return { reply: a.reply, html: a.html === true };
  }
  return undefined;
}

type Ran = { exit: number; stdout: string; stderr: string } | { fault: string; stderr?: string };

// ── stopping a door together with what it started ───────────────────────────────────────────────────────────────
// Each door is started as the leader of a new process group (macOS and Linux), and the programs it starts stay in
// that group unless they leave it on purpose. Killing the group therefore stops the door and its helpers at once.
// Without this, a door stopped for taking too long could leave a helper running that finishes the work after the
// principal was told the door failed, and sending the message again would then do the work twice.
const GROUPS = process.platform !== "win32";

function stopDoor(proc: { pid: number; kill: (signal?: number | NodeJS.Signals) => void }): void {
  if (GROUPS) { try { process.kill(-proc.pid, "SIGKILL"); return; } catch { /* no such group: fall back to the program itself */ } }
  try { proc.kill("SIGKILL"); } catch { /* already gone */ }
}

// A program in its own group no longer dies with the bridge when the service is stopped, so while any door is
// running the bridge listens for the signals that stop it, stops the doors, and then lets the signal do what it
// would have done anyway. With no door running nothing is listened for and the bridge stops exactly as before.
const STOP_SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
const running = new Set<{ pid: number; kill: (signal?: number | NodeJS.Signals) => void }>();
const stopAll = (): void => { for (const proc of running) stopDoor(proc); };
const onSignal: Partial<Record<(typeof STOP_SIGNALS)[number], () => void>> = {};
function watch(on: boolean): void {
  if (!GROUPS) return;
  for (const signal of STOP_SIGNALS) {
    if (on && !onSignal[signal]) {
      const handler = (): void => { stopAll(); watch(false); process.kill(process.pid, signal); };
      onSignal[signal] = handler;
      process.on(signal, handler);
    } else if (!on && onSignal[signal]) {
      process.removeListener(signal, onSignal[signal]!);
      delete onSignal[signal];
    }
  }
  if (on) process.on("exit", stopAll); else process.removeListener("exit", stopAll);
}

async function runOne(door: Door, input: DoorInput, opts: RunOptions): Promise<Ran> {
  const argv = [...door.command, "--source", input.source, "--message-id", input.messageId, ...(input.replyTo ? ["--reply-to", input.replyTo] : [])];
  const env: Record<string, string | undefined> = {
    ...(opts.env ?? process.env), NO_COLOR: "1", RELAY_DOOR_NAME: door.name,
    RELAY_DOOR_REPLY_TEXT: input.replyTo && typeof input.replyText === "string" ? input.replyText : undefined,
    RELAY_DOOR_REPLY_FROM_BOT: input.replyTo && input.replyFromBot !== undefined ? (input.replyFromBot ? "1" : "0") : undefined,
  };
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(argv, { stdin: new TextEncoder().encode(input.text), stdout: "pipe", stderr: "pipe", env: Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === "string")), ...(opts.cwd ? { cwd: opts.cwd } : {}), ...(GROUPS ? { detached: true } : {}) });
  } catch (e) { return { fault: `it could not be started: ${String((e as Error).message ?? e).slice(0, 120)}` }; }
  if (running.size === 0) watch(true);
  running.add(proc);
  void proc.exited.catch(() => undefined).then(() => { running.delete(proc); if (running.size === 0) watch(false); });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((done) => { timer = setTimeout(() => { stopDoor(proc); done("timeout"); }, door.timeoutMs); });
  const finished = Promise.all([readCapped(proc.stdout as ReadableStream<Uint8Array>, MAX_OUTPUT_BYTES), readCapped(proc.stderr as ReadableStream<Uint8Array>, 64_000), proc.exited]);
  finished.catch(() => {}); // when the time limit wins the race, a late read error has no one left to tell
  // The race, not the reads, ends the wait: a killed program's child can keep the pipes open long after it.
  const result = await Promise.race([finished, timeout]).catch((e): { fault: string } => ({ fault: `its output could not be read: ${String((e as Error).message ?? e).slice(0, 120)}` }));
  clearTimeout(timer);
  if (result === "timeout") return { fault: `it gave no answer within ${Math.round(door.timeoutMs / 100) / 10} seconds` };
  if (!Array.isArray(result)) return result;
  const [out, err, exit] = result;
  if (out.over) return { fault: "it printed far more than a reply", stderr: err.text };
  return { exit, stdout: out.text, stderr: err.text };
}

const tail = (s: string): string => s.trim().slice(-200);

/**
 * Offers one message to the doors, in order. Logs one `door` event for every program that ran, with how it ended
 * and how long it took; never the message or the reply. Never throws.
 */
export async function runDoors(doors: readonly Door[], input: DoorInput, opts: RunOptions): Promise<DoorOutcome> {
  let started = false;
  for (const door of doors) {
    if (door.repliesOnly && !input.replyTo) continue;
    if (door.match && !door.match.test(input.text)) continue;
    if (!started) { started = true; try { opts.onStart?.(); } catch { /* cosmetic */ } }
    const t0 = Date.now();
    let ran: Ran;
    try { ran = await runOne(door, input, opts); } catch (e) { ran = { fault: `the bridge could not run it: ${String((e as Error).message ?? e).slice(0, 120)}` }; }
    const ms = Date.now() - t0;
    const facts = { door: door.name, source: input.source, ms };
    if ("fault" in ran) {
      opts.log("door", { ...facts, outcome: "failed", reason: ran.fault, ...(ran.stderr?.trim() ? { stderr: tail(ran.stderr) } : {}) });
      return { kind: "failed", door: door.name, reason: ran.fault };
    }
    if (ran.exit === NOT_MINE) { opts.log("door", { ...facts, outcome: "not_mine" }); continue; }
    if (ran.exit !== 0) {
      const reason = `it stopped with exit code ${ran.exit}`;
      opts.log("door", { ...facts, outcome: "failed", reason, exit: ran.exit, ...(ran.stderr.trim() ? { stderr: tail(ran.stderr) } : {}) });
      return { kind: "failed", door: door.name, reason };
    }
    const answer = parseAnswer(ran.stdout);
    if (!answer) {
      const reason = "its answer was not the JSON a door must print";
      opts.log("door", { ...facts, outcome: "failed", reason, ...(ran.stderr.trim() ? { stderr: tail(ran.stderr) } : {}) });
      return { kind: "failed", door: door.name, reason };
    }
    opts.log("door", { ...facts, outcome: "answered", chars: answer.reply.length, html: answer.html, ...(ran.stderr.trim() ? { stderr: tail(ran.stderr) } : {}) });
    return { kind: "answered", door: door.name, reply: answer.reply, html: answer.html };
  }
  return { kind: "none" };
}

// ── the command line: check the file, or try a message by hand ────────────────────────────────────────────────────
const DEFAULT_PATH = join(resolve(import.meta.dir, "..", "..", ".."), "LIFEOS", "USER", "RELAY", "state", DOORS_FILE);
const COMMANDS: Record<string, { line: string; help: string }> = {
  check: {
    line: "read the doors file and list the doors, or say what is wrong with it",
    help: `bun doors.ts check [--file PATH] [--json]

Reads the doors file exactly as the bridge does and lists each door: its name, its first-look pattern, its command
and its time limit. Runs nothing. Exit code 0 when the file is fine (or absent: doors are then off), 1 when the
bridge would refuse it.

  --file PATH   read this file instead of ${DEFAULT_PATH}
  --json        print the result as JSON

Example: bun doors.ts check`,
  },
  try: {
    line: "offer one message to the doors, as the bridge would, and show the answer",
    help: `bun doors.ts try [--file PATH] [--voice] [--message-id N] [--reply-to N] [--reply-text TEXT] [--json] <message…>

Runs the doors on a message you type here and prints which door answered and what it would have the bridge send.
Nothing is sent to Telegram, but the door's own program really runs, so a door that files a note files one.
Exit code 0 when a door answered, 3 when none took the message (the assistant would get it), 1 when a door failed.

  --file PATH        read this file instead of the bridge's own doors file
  --voice            offer it as a voice note's transcript (--source telegram-voice)
  --message-id N     the message number to pass on (default 0)
  --reply-to N       offer it as a reply to message N
  --reply-text TEXT  what the replied-to message said
  --json             print the result as JSON

Example: bun doors.ts try note buy more coffee`,
  },
};

function usage(): string {
  return ["doors.ts: your own commands on the Telegram line, answered before the assistant is asked", "", "Usage: bun doors.ts <command> [options]", "",
    ...Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(6)} ${c.line}`), "", "Each command takes --help. The file and what a door must do: LIFEOS/DOCUMENTATION/Setup/Relay.md § Phrase doors."].join("\n");
}

function closest(word: string, options: string[]): string {
  const distance = (a: string, b: string): number => {
    const row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) { let prev = row[0]!; row[0] = i; for (let j = 1; j <= b.length; j++) { const keep = row[j]!; row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = keep; } }
    return row[b.length]!;
  };
  return options.reduce((best, o) => (distance(word, o) < distance(word, best) ? o : best));
}

export async function main(argv: string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h") { out(usage()); return 0; }
  if (cmd === "help") { const topic = rest[0]; if (topic && COMMANDS[topic]) out(COMMANDS[topic].help); else out(usage()); return 0; }
  if (!COMMANDS[cmd]) { err(`Unknown command "${cmd}". Did you mean "${closest(cmd, Object.keys(COMMANDS))}"?\nRun \`bun doors.ts --help\` for the list.`); return 2; }
  if (rest.includes("--help") || rest.includes("-h")) { out(COMMANDS[cmd].help); return 0; }
  const valued = cmd === "check" ? ["--file"] : ["--file", "--message-id", "--reply-to", "--reply-text"];
  const plain = cmd === "check" ? ["--json"] : ["--json", "--voice"];
  const flags = new Map<string, string>();
  const words: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === "--") { words.push(...rest.slice(i + 1)); break; }
    if (valued.includes(a)) { const v = rest[++i]; if (v === undefined) { err(`${a} needs a value. Run \`bun doors.ts ${cmd} --help\`.`); return 2; } flags.set(a, v); }
    else if (plain.includes(a)) flags.set(a, "1");
    else if (a.startsWith("--")) { err(`Unknown option "${a}" for ${cmd}. Did you mean "${closest(a, [...valued, ...plain])}"?\nRun \`bun doors.ts ${cmd} --help\`.`); return 2; }
    else words.push(a);
  }
  const path = flags.get("--file") ?? DEFAULT_PATH;
  const json = flags.has("--json");
  const read = readDoors(path);
  if ("error" in read) {
    if (json) out(JSON.stringify({ ok: false, file: path, error: read.error })); else err(`The doors file ${path} would be refused: ${read.error}.`);
    return 1;
  }
  if (cmd === "check") {
    if (words.length) { err(`check takes no message. Run \`bun doors.ts check --help\`.`); return 2; }
    if (json) { out(JSON.stringify({ ok: true, file: path, present: !read.off, doors: read.doors.map((d) => ({ name: d.name, match: d.match?.source ?? null, flags: d.match?.flags ?? null, command: d.command, timeoutMs: d.timeoutMs, repliesOnly: d.repliesOnly })) })); return 0; }
    if (read.off) { out(`No doors file at ${path}: doors are off, and every message goes to the assistant.`); return 0; }
    out(`${read.doors.length} door${read.doors.length === 1 ? "" : "s"} in ${path}${read.doors.length ? ", tried in this order:" : ": doors are off."}`);
    for (const [i, d] of read.doors.entries()) {
      out(`  ${i + 1}. ${d.name}${d.repliesOnly ? "  (replies only)" : ""}`);
      out(`     first look: ${d.match ? `/${d.match.source}/${d.match.flags}` : d.repliesOnly ? "none, asked about every reply" : "none, asked about every message"}`);
      out(`     command:    ${d.command.join(" ")}   (up to ${d.timeoutMs / 1000} s)`);
    }
    return 0;
  }
  const text = words.join(" ");
  if (!text.trim()) { err("try needs a message, for example: bun doors.ts try note buy more coffee"); return 2; }
  const events: Record<string, unknown>[] = [];
  const outcome = await runDoors(read.doors, {
    text, source: flags.has("--voice") ? "telegram-voice" : "telegram", messageId: flags.get("--message-id") ?? "0",
    ...(flags.has("--reply-to") ? { replyTo: flags.get("--reply-to")! } : {}), ...(flags.has("--reply-text") ? { replyText: flags.get("--reply-text")!, replyFromBot: true } : {}),
  }, { log: (_event, data) => { if (data) events.push(data); }, cwd: dirname(resolve(path)) });
  if (json) out(JSON.stringify({ ok: outcome.kind !== "failed", outcome, doorsRun: events }));
  else {
    for (const e of events) out(`ran ${String(e.door)}: ${String(e.outcome)} in ${String(e.ms)} ms${e.reason ? ` (${String(e.reason)})` : ""}${e.stderr ? `\n  its error output: ${String(e.stderr)}` : ""}`);
    if (outcome.kind === "none") out("No door took it: the assistant would get this message.");
    else if (outcome.kind === "failed") out(`The bridge would send: ${failureLine(outcome.door, outcome.reason)}`);
    else out(outcome.reply.trim() ? `The bridge would send${outcome.html ? " (as Telegram HTML)" : ""}:\n${outcome.reply}` : `"${outcome.door}" answered in its own way; the bridge would send nothing.`);
  }
  return outcome.kind === "answered" ? 0 : outcome.kind === "none" ? NOT_MINE : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
