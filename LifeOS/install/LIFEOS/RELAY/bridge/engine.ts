/**
 * engine.ts — Relay+ warm conversation engine (Phase 1, ISC-11..20).
 *
 * One long-lived Claude Code process per conversation, fed user lines over stream-json, instead of one process per
 * text. Follow-ups skip the cold start, the stream carries text deltas for live replies, and background tasks can
 * report after the turn that launched them.
 *
 * What the spikes established (specs/spikes/A–C, Claude Code 2.1.337):
 *   - Each turn emits `system/init`, then the replay of the user line (`--replay-user-messages`, `isReplay: true`),
 *     then its events, then exactly one `result`.
 *   - The replay marks when the CLI *takes* a line, not when it was written. A line written while a turn is running
 *     waits, and is replayed when its own turn starts.
 *   - When a background task finishes, the CLI runs a turn **of its own**: a `result` that no user line asked for.
 * So a `result` belongs to the replayed line still waiting for one. With none waiting, it is a background report,
 * handed to `onReport` and sent as a new message. Every text therefore gets exactly one reply of its own; the
 * handler's per-conversation queue keeps one turn in flight.
 *
 * The child's argv, env and guard come from session.ts; this file only runs the process.
 */
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from "node:child_process";

/** A run with no turn in flight and no live background task is closed after this long (ISC-14). */
export const KEEP_READY_MS = 15 * 60_000;
/** At most this many runs stay open; the least recently used idle run is closed first (ISC-14). */
export const MAX_OPEN_RUNS = 4;
/** A run kept open for live background tasks is closed this long after its last text's reply (ISC-16). */
export const BACKGROUND_CAP_MS = 60 * 60_000;
/** How often the pool looks for idle runs to close. */
export const SWEEP_EVERY_MS = 30_000;
/** What the principal is told when the background cap closes a run whose tasks were still going. */
export const BACKGROUND_CAP_NOTE = "⏱️ A background task was still running an hour after your last message, so I closed it (background cap). Anything it already finished stays done; ask me to pick it up again if you still want it.";

const TERMINAL_TASK = new Set(["completed", "failed", "killed", "stopped", "error", "cancelled"]);

export interface RunSpec {
  /** The claude binary (or a stand-in in tests). */
  bin: string;
  /** The complete argv, session flag (--session-id or --resume) included. */
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  sessionId: string;
  /** Whatever the caller wants to know this run by: who it answers and on which thread, for background reports. */
  meta: RunMeta;
  /** Identifies everything that shapes the process besides the session: model, effort, system prompt, guard. A run
   *  whose fingerprint no longer matches is closed and the conversation resumes in a new one (ISC-17, ISC-45). */
  fingerprint: string;
}
export interface RunMeta { sender: string; thread?: string }

export type TurnEnd =
  | { kind: "result"; resultLine: string; result: Record<string, unknown> }
  | { kind: "exit"; code: number | null; stderr: string }
  | { kind: "killed"; reason: string };

export interface TurnOptions {
  /** Every stdout line that belongs to this turn, from its replay to its result. */
  onLine?: (line: string) => void;
}

export interface RunEvents {
  log: (event: string, data?: Record<string, unknown>) => void;
  /** A `result` no user line asked for: a background task reporting back (ISC-16). */
  onReport?: (run: ConversationRun, text: string, result: Record<string, unknown>) => void;
  /** The process ended, for whatever reason. */
  onClosed?: (run: ConversationRun, why: string) => void;
}

type Spawner = (bin: string, args: string[], opts: SpawnOptionsWithoutStdio) => ChildProcessWithoutNullStreams;

interface PendingTurn { resolve: (end: TurnEnd) => void; opts: TurnOptions; writtenAt: number }

/** The one stream-json line that carries a user message. Leading-slash text would parse as a CLI command (#1158). */
export function userLine(text: string): string {
  return `${JSON.stringify({ type: "user", message: { role: "user", content: /^\s*\//.test(text) ? `User message: ${text}` : text } })}\n`;
}

export class ConversationRun {
  readonly key: string;
  readonly sessionId: string;
  readonly fingerprint: string;
  readonly meta: RunMeta;
  readonly pid: number | undefined;
  /** Background task ids started and not yet finished, nested subagent tasks included. */
  readonly liveTasks = new Set<string>();
  /** When anything last came out of the process. */
  lastActivity: number;
  /** When the last user turn ended (its result, or its write if none yet); the background cap counts from here. */
  lastTurnEnd: number;
  closed = false;
  /** The pool's own order of use, for least-recently-used eviction. */
  lastUsed: number;
  private readonly proc: ChildProcessWithoutNullStreams;
  /** Written, not yet taken by the CLI. */
  private readonly waiting: PendingTurn[] = [];
  /** Taken (replayed), waiting for its result. */
  private taken: PendingTurn | undefined;
  /** A turn the CLI started on its own is running (an init with no user line taken). */
  private ownTurn = false;
  private buf = "";
  private stderr = "";

  constructor(key: string, spec: RunSpec, private readonly events: RunEvents, spawn: Spawner = nodeSpawn as unknown as Spawner, private readonly now: () => number = Date.now) {
    this.key = key;
    this.sessionId = spec.sessionId;
    this.fingerprint = spec.fingerprint;
    this.meta = spec.meta;
    this.lastActivity = this.lastTurnEnd = this.lastUsed = now();
    this.proc = spawn(spec.bin, spec.args, { cwd: spec.cwd, env: spec.env });
    this.pid = this.proc.pid;
    // A write after the child exits raises EPIPE on the stream; unhandled, it would take the bridge down.
    this.proc.stdin.on("error", (error) => { this.events.log("stdin_error", { key: this.key, error: String(error).slice(0, 120) }); });
    this.proc.stdout.on("data", (d: Buffer | string) => this.onData(String(d)));
    this.proc.stderr.on("data", (d: Buffer | string) => { this.stderr = (this.stderr + String(d)).slice(-4000); });
    this.proc.on("error", (error) => this.finish("spawn_error", { kind: "exit", code: null, stderr: String(error).slice(0, 300) }));
    this.proc.on("close", (code) => this.finish("exit", { kind: "exit", code, stderr: this.stderr }));
    this.events.log("run_opened", { key: this.key, pid: this.pid, resumed: spec.args.includes("--resume") });
  }

  /** A user turn is waiting for, or running towards, its result; or the CLI is running a turn of its own. */
  get busy(): boolean { return this.waiting.length > 0 || this.taken !== undefined || this.ownTurn; }
  get idle(): boolean { return !this.busy && this.liveTasks.size === 0; }

  /** Write one user line and resolve with how its turn ended. Never rejects. */
  turn(text: string, opts: TurnOptions = {}): Promise<TurnEnd> {
    if (this.closed) return Promise.resolve({ kind: "exit", code: null, stderr: "run already closed" });
    this.lastUsed = this.now();
    return new Promise<TurnEnd>((resolve) => {
      this.waiting.push({ resolve, opts, writtenAt: this.now() });
      try { this.proc.stdin.write(userLine(text)); }
      catch (error) { this.waiting.pop(); resolve({ kind: "exit", code: null, stderr: `stdin write failed: ${String(error).slice(0, 120)}` }); }
    });
  }

  /** End the process now. Turns still pending resolve as killed. */
  kill(reason: string): void {
    if (this.closed) return;
    this.events.log("run_killed", { key: this.key, pid: this.pid, reason });
    this.finish(reason, { kind: "killed", reason });
    try { this.proc.stdin.end(); } catch { /* already closed */ }
    try { this.proc.kill("SIGKILL"); } catch { /* already gone */ }
  }

  private onData(chunk: string): void {
    this.lastActivity = this.now();
    this.buf += chunk;
    for (let nl = this.buf.indexOf("\n"); nl >= 0; nl = this.buf.indexOf("\n")) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      if (line.trim()) this.onLine(line);
    }
  }

  private onLine(line: string): void {
    let j: { type?: string; subtype?: string; isReplay?: boolean; task_id?: string; status?: string; patch?: { status?: string }; result?: unknown };
    try { j = JSON.parse(line); } catch { return; }
    if (j.type === "user" && j.isReplay === true) {
      const next = this.waiting.shift();
      if (next) { this.taken = next; this.ownTurn = false; }
    }
    if (j.type === "system" && j.subtype === "init" && !this.taken && this.waiting.length === 0) this.ownTurn = true;
    if (j.type === "system" && j.subtype === "task_started" && typeof j.task_id === "string") this.liveTasks.add(j.task_id);
    if (j.type === "system" && (j.subtype === "task_updated" || j.subtype === "task_notification") && typeof j.task_id === "string") {
      const status = j.subtype === "task_updated" ? j.patch?.status : j.status;
      if (status && TERMINAL_TASK.has(status)) this.liveTasks.delete(j.task_id);
    }
    const owner = this.taken;
    if (owner) { try { owner.opts.onLine?.(line); } catch { /* a listener bug never breaks the run */ } }
    if (j.type !== "result") return;
    if (owner) {
      this.taken = undefined;
      this.lastTurnEnd = this.now();
      owner.resolve({ kind: "result", resultLine: line, result: j as Record<string, unknown> });
      return;
    }
    // No user line was waiting for this result: the CLI ran a turn of its own, a background task reporting back.
    this.ownTurn = false;
    const text = typeof j.result === "string" ? j.result.trim() : "";
    this.events.log("background_result", { key: this.key, chars: text.length, liveTasks: this.liveTasks.size });
    if (text && (j as { is_error?: boolean }).is_error !== true) {
      try { this.events.onReport?.(this, text, j as Record<string, unknown>); } catch (error) { this.events.log("background_report_failed", { key: this.key, error: String(error).slice(0, 160) }); }
    }
  }

  private finish(why: string, end: TurnEnd): void {
    if (this.closed) return;
    this.closed = true;
    const pending = [...(this.taken ? [this.taken] : []), ...this.waiting.splice(0)];
    this.taken = undefined;
    for (const p of pending) p.resolve(end);
    this.events.log("run_closed", { key: this.key, pid: this.pid, why, pendingTurns: pending.length, liveTasks: this.liveTasks.size, ...(end.kind === "exit" ? { code: end.code } : {}) });
    try { this.events.onClosed?.(this, why); } catch { /* never throws into the process handlers */ }
  }
}

export interface PoolOptions {
  max?: number;
  keepReadyMs?: number | (() => number);
  backgroundCapMs?: number;
  now?: () => number;
  spawn?: Spawner;
  log: (event: string, data?: Record<string, unknown>) => void;
  /** A background task's report, or the background-cap note, for the conversation the run belongs to. */
  onReport?: (meta: RunMeta, text: string) => void;
}

/** The open runs, at most `max`, closed when idle for keep-ready or at the background cap. */
export class RunPool {
  private readonly runs = new Map<string, ConversationRun>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly max: number;
  private readonly backgroundCapMs: number;
  private readonly now: () => number;

  constructor(private readonly opts: PoolOptions) {
    this.max = opts.max ?? MAX_OPEN_RUNS;
    this.backgroundCapMs = opts.backgroundCapMs ?? BACKGROUND_CAP_MS;
    this.now = opts.now ?? Date.now;
  }

  get size(): number { return this.runs.size; }
  keys(): string[] { return [...this.runs.keys()]; }

  /** The live run for this conversation, if one is open. */
  get(key: string): ConversationRun | undefined {
    const run = this.runs.get(key);
    if (run?.closed) { this.runs.delete(key); return undefined; }
    return run;
  }

  /** Open a run for this conversation, replacing any run it had, and make room under the cap first. */
  open(key: string, spec: RunSpec): ConversationRun {
    this.close(key, "replaced");
    this.makeRoom();
    const run = new ConversationRun(key, spec, {
      log: this.opts.log,
      onReport: (r, text) => this.opts.onReport?.(r.meta, text),
      onClosed: (r) => { if (this.runs.get(r.key) === r) this.runs.delete(r.key); },
    }, this.opts.spawn, this.now);
    this.runs.set(key, run);
    return run;
  }

  close(key: string, why: string): void {
    const run = this.runs.get(key);
    if (!run) return;
    this.runs.delete(key);
    run.kill(why);
  }

  /** Close every run whose key matches, e.g. the runs of one sender after a settings change (ISC-17). */
  closeWhere(match: (key: string, run: ConversationRun) => boolean, why: string): number {
    let n = 0;
    for (const [key, run] of [...this.runs]) if (match(key, run)) { this.close(key, why); n++; }
    return n;
  }

  closeAll(why: string): void { for (const key of [...this.runs.keys()]) this.close(key, why); }

  private keepReadyMs(): number {
    const k = this.opts.keepReadyMs;
    return typeof k === "function" ? k() : k ?? KEEP_READY_MS;
  }

  /** Under the cap, the least recently used idle run goes first. A busy run is never closed to make room. */
  private makeRoom(): void {
    while (this.runs.size >= this.max) {
      const idle = [...this.runs.values()].filter((r) => r.idle).sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (!idle) { this.opts.log("pool_over_cap", { open: this.runs.size, max: this.max }); return; }
      this.opts.log("run_evicted", { key: idle.key, open: this.runs.size });
      this.close(idle.key, "evicted");
    }
  }

  /** Close idle runs past keep-ready, and runs held open by background tasks past the background cap. */
  sweep(): void {
    const now = this.now();
    for (const run of [...this.runs.values()]) {
      if (run.closed) { this.runs.delete(run.key); continue; }
      if (run.busy) continue;
      if (run.liveTasks.size > 0) {
        if (now - run.lastTurnEnd >= this.backgroundCapMs) {
          this.opts.log("background_cap", { key: run.key, liveTasks: run.liveTasks.size });
          try { this.opts.onReport?.(run.meta, BACKGROUND_CAP_NOTE); } catch { /* the close still happens */ }
          this.close(run.key, "background_cap");
        }
        continue;
      }
      if (now - Math.max(run.lastActivity, run.lastTurnEnd) >= this.keepReadyMs()) this.close(run.key, "idle");
    }
  }

  start(): this {
    this.timer ??= setInterval(() => this.sweep(), SWEEP_EVERY_MS);
    this.timer.unref?.();
    return this;
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }
}
