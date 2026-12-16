/**
 * Relay+ Phase 1: the warm conversation engine (engine.ts) and its argv/env (run-spec.ts), against the stream-json
 * fake-claude and FakeTelegram. Offline: only 127.0.0.1 and child processes.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CAP_MS, BACKGROUND_CAP_NOTE, KEEP_READY_MS, RunPool, type RunMeta, type RunSpec, type TurnEnd } from "./engine.ts";
import { isLostSession, runArgs, runEnv, runFingerprint } from "./run-spec.ts";
import { TelegramClient } from "./telegram.ts";
import { FakeTelegram, FAKE_TOKEN } from "./testing/FakeTelegram.ts";

const FAKE_CLAUDE = join(import.meta.dir, "testing", "fake-claude.ts");
const GUARD = JSON.stringify({ hooks: { PreToolUse: [{ matcher: ".*", hooks: [{ type: "command", command: "\"/x/hooks/TextingGuard.hook.ts\" --relay", timeout: 300, onFailure: "block" }] }] } });
const TOOLS = "Read Grep Glob Bash Edit Write MultiEdit NotebookEdit Skill Agent WebFetch WebSearch ToolSearch TodoWrite";

let dir: string;
let pool: RunPool | undefined;
let now = 1_000_000;
const events: { event: string; data?: Record<string, unknown> }[] = [];
const reports: { meta: RunMeta; text: string }[] = [];

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "relay-engine-")); events.length = 0; reports.length = 0; now = 1_000_000; });
afterEach(() => { pool?.closeAll("test_end"); pool?.stop(); pool = undefined; rmSync(dir, { recursive: true, force: true }); });

function newPool(opts: { max?: number } = {}): RunPool {
  pool = new RunPool({ ...opts, now: () => now, log: (event, data) => events.push({ event, ...(data ? { data } : {}) }), onReport: (meta, text) => reports.push({ meta, text }) });
  return pool;
}

function spec(sessionFlag: string[] = ["--session-id", "s-1"], extraEnv: Record<string, string> = {}, sender = "tg:777"): RunSpec {
  const args = [...runArgs({ systemPrompt: "soul", model: "opus", guardSettings: GUARD, allowedTools: TOOLS }), ...sessionFlag];
  const env = runEnv({ ...process.env, ANTHROPIC_API_KEY: "sk-must-not-pass", ...extraEnv } as Record<string, string | undefined>, { sender, threadKey: `${sender}:t`, stateDir: dir });
  env.FAKE_CLAUDE_LOG = join(dir, "claude.jsonl");
  return { bin: FAKE_CLAUDE, args, cwd: dir, env: env as NodeJS.ProcessEnv, sessionId: sessionFlag[1] ?? "s-1", meta: { sender, thread: `Telegram;-;${sender}` }, fingerprint: "fp-1" };
}

const resultText = (end: TurnEnd): string => (end.kind === "result" ? String(end.result.result) : `<${end.kind}>`);
const calls = () => { try { return readFileSync(join(dir, "claude.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error("condition not met in time"); await Bun.sleep(10); }
}

test("ISC-11: argv keeps the guard, strict empty MCP and the tool list, adds stream-json in, partials and replays; env is scrubbed and armed", () => {
  const args = runArgs({ systemPrompt: "soul", model: "opus", guardSettings: GUARD, allowedTools: TOOLS });
  const after = (flag: string) => args[args.indexOf(flag) + 1];
  expect(after("--settings")).toBe(GUARD);
  expect(after("--input-format")).toBe("stream-json");
  expect(after("--output-format")).toBe("stream-json");
  expect(args).toContain("--include-partial-messages");
  expect(args).toContain("--replay-user-messages");
  expect(args).toContain("--strict-mcp-config");
  expect(after("--mcp-config")).toBe(JSON.stringify({ mcpServers: {} }));
  expect(after("--allowedTools")).toBe(TOOLS);
  expect(after("--setting-sources")).toBe("user");
  expect(after("--model")).toBe("opus");
  expect(runArgs({ systemPrompt: "s", guardSettings: GUARD, allowedTools: TOOLS })).not.toContain("--model");
  const env = runEnv({ ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t", ANTHROPIC_BASE_URL: "u", CLAUDECODE: "1", PATH: "/bin" }, { sender: "tg:1", threadKey: "tg:1:t", stateDir: "/state" });
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDECODE"]) expect(k in env).toBe(false);
  expect(env).toMatchObject({ PATH: "/bin", LIFEOS_TEXTING_SESSION: "tg:1", LIFEOS_TEXTING_STATE: "/state", LIFEOS_TEXTING_GUARD_OWNED: "1", LIFEOS_NOTIFICATION_CHANNEL: "headless" });
});

test("ISC-17: the run fingerprint ignores the rebuilt prompt context but changes with model, guard, tools or guard env", () => {
  const env = runEnv({}, { sender: "tg:1", threadKey: "tg:1:t", stateDir: "/state" });
  const fp = (o: { prompt?: string; model?: string; guard?: string; tools?: string }, e = env) =>
    runFingerprint(runArgs({ systemPrompt: o.prompt ?? "soul + one-pager at 08:15", model: o.model ?? "opus", guardSettings: o.guard ?? GUARD, allowedTools: o.tools ?? TOOLS }), e);
  const base = fp({});
  expect(fp({ prompt: "soul + one-pager at 08:16, memory edited" })).toBe(base);
  expect(fp({ model: "sonnet" })).not.toBe(base);
  expect(fp({ guard: GUARD.replace("--relay", "--relay --strict") })).not.toBe(base);
  expect(fp({ tools: "Read Grep" })).not.toBe(base);
  expect(fp({}, { ...env, LIFEOS_TEXTING_STATE: "/other" })).not.toBe(base);
});

test("one warm process answers successive texts in its session, with the API key scrubbed", async () => {
  const p = newPool();
  const run = p.open("tg:777#fp", spec());
  expect(resultText(await run.turn("hello"))).toBe("new: hello");
  expect(resultText(await run.turn("again"))).toBe("continuing: again");
  expect(p.get("tg:777#fp")).toBe(run);
  const c = calls();
  expect(new Set(c.map((x) => x.pid)).size).toBe(1);
  expect(c.every((x) => x.hasApiKey === false && x.texting === "tg:777" && x.guardOwned === "1" && x.model === "opus")).toBe(true);
  expect(c[0].args).toContain("--replay-user-messages");
});

test("ISC-12 / ISC-91: a burst of 15 numbered texts in under 3 s gets 15 replies, each carrying only its own number", async () => {
  const fake = new FakeTelegram().start();
  try {
    const client = new TelegramClient({ token: FAKE_TOKEN, fetch: fake.fetcher() });
    const p = newPool();
    const key = "tg:777#fp";
    // The handler's per-conversation queue (handler.ts handleTurn): each text waits for the one before it.
    let chain: Promise<unknown> = Promise.resolve();
    const handle = (text: string, messageId: number) => {
      chain = chain.then(async () => {
        const run = p.get(key) ?? p.open(key, spec());
        const end = await run.turn(text);
        await client.sendText("777", resultText(end), false, undefined, messageId);
      });
    };
    const t0 = Date.now();
    for (let i = 1; i <= 15; i++) fake.userSays(777, `text ${i}`);
    let seen = 0;
    for await (const u of client.updates()) { handle(u.message.text, u.message.message_id); if (++seen === 15) break; }
    expect(Date.now() - t0).toBeLessThan(3000);
    await fake.sentReach(15, 10_000);
    const texts = fake.sent.map((m) => m.text);
    expect(texts).toHaveLength(15);
    texts.forEach((t, i) => {
      const n = i + 1;
      expect(t).toMatch(new RegExp(`^(new|continuing): text ${n}$`));
      // Exactly one number per reply: nothing folded in from a neighbour.
      expect(t.match(/\d+/g)).toEqual([String(n)]);
    });
    expect(fake.sent.map((m) => m.reply_to)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(new Set(calls().map((c) => c.pid)).size).toBe(1);
  } finally { await fake.stop(); }
});

test("ISC-14: an idle run closes at keep-ready, not before", async () => {
  const p = newPool();
  const run = p.open("a", spec());
  await run.turn("hi");
  now += KEEP_READY_MS - 1000;
  p.sweep();
  expect(p.get("a")).toBe(run);
  now += 2000;
  p.sweep();
  expect(p.get("a")).toBeUndefined();
  expect(events.some((e) => e.event === "run_closed" && e.data?.why === "idle")).toBe(true);
});

test("ISC-14: at most 4 runs; opening a 5th closes the least recently used idle one", async () => {
  const p = newPool();
  for (const k of ["a", "b", "c", "d"]) { now += 1000; await p.open(k, spec()).turn(`hi ${k}`); }
  now += 1000;
  await p.get("a")!.turn("a again");
  now += 1000;
  p.open("e", spec());
  expect(p.size).toBe(4);
  expect(p.get("b")).toBeUndefined();
  expect(p.keys().sort()).toEqual(["a", "c", "d", "e"]);
  expect(events.find((e) => e.event === "run_evicted")?.data?.key).toBe("b");
});

test("ISC-15: resuming a session the CLI no longer has fails as lost; a fresh run then answers", async () => {
  const p = newPool();
  const lost = await p.open("a", spec(["--resume", "gone-session"])).turn("hello");
  expect(lost.kind).toBe("exit");
  expect(lost.kind === "exit" && isLostSession(lost.stderr)).toBe(true);
  expect(p.get("a")).toBeUndefined();
  // askDA's retry: resume: false closes nothing left and opens a fresh session, on the thread view.
  const fresh = await p.open("a", spec(["--session-id", "s-2"])).turn("hello");
  expect(resultText(fresh)).toBe("new: hello");
});

test("ISC-16: a background task reports after its turn as a new message; live tasks keep the run open past keep-ready", async () => {
  const p = newPool();
  const run = p.open("a", spec());
  expect(resultText(await run.turn("bg 150"))).toBe("launched");
  expect(run.liveTasks.size).toBe(1);
  now += KEEP_READY_MS + 1000;
  p.sweep();
  expect(p.get("a")).toBe(run);
  await until(() => reports.length === 1);
  expect(reports[0]).toEqual({ meta: { sender: "tg:777", thread: "Telegram;-;tg:777" }, text: "background done: task-1" });
  await until(() => run.liveTasks.size === 0 && !run.busy);
  now += KEEP_READY_MS + 1000;
  p.sweep();
  expect(p.get("a")).toBeUndefined();
});

test("ISC-16: a text written while the CLI runs a background turn of its own gets its own result, and the report stays a report", async () => {
  const p = newPool();
  const run = p.open("a", spec(["--session-id", "s-1"], { FAKE_CLAUDE_BG_WORD_MS: "60" }));
  expect(resultText(await run.turn("bg 50"))).toBe("launched");
  await until(() => events.length > 0 && calls().length >= 1);
  await Bun.sleep(90); // the background turn has started streaming
  expect(resultText(await run.turn("kiwi"))).toBe("continuing: kiwi");
  await until(() => reports.length === 1);
  expect(reports[0]!.text).toBe("background done: task-1");
});

test("ISC-16: at the background cap a run still holding live tasks is closed with a note", async () => {
  const p = newPool();
  const run = p.open("a", spec());
  expect(resultText(await run.turn("bg 600000"))).toBe("launched");
  now += BACKGROUND_CAP_MS - 1000;
  p.sweep();
  expect(p.get("a")).toBe(run);
  now += 2000;
  p.sweep();
  expect(p.get("a")).toBeUndefined();
  expect(reports.map((r) => r.text)).toEqual([BACKGROUND_CAP_NOTE]);
  expect(events.some((e) => e.event === "run_closed" && e.data?.why === "background_cap")).toBe(true);
});

test("ISC-17: closing one conversation's run leaves the others open", async () => {
  const p = newPool();
  for (const k of ["tg:1#x", "tg:2#x", "tg:1:thread#x"]) await p.open(k, spec()).turn("hi");
  expect(p.closeWhere((key) => key === "tg:1#x", "settings_changed")).toBe(1);
  expect(p.keys().sort()).toEqual(["tg:1:thread#x", "tg:2#x"]);
});

test("ISC-20: a crash mid-turn ends that turn; the next text starts a new run and is answered", async () => {
  const p = newPool();
  const run = p.open("a", spec());
  const crashed = await run.turn("crash");
  expect(crashed.kind).toBe("exit");
  expect(crashed.kind === "exit" && crashed.code).toBe(1);
  expect(p.get("a")).toBeUndefined();
  const next = p.open("a", spec(["--resume", "s-1"]));
  expect(resultText(await next.turn("still there?"))).toBe("continuing: still there?");
  expect(next.pid).not.toBe(run.pid);
});

test("kill resolves the pending turn as killed and closes the run (stop, timeout)", async () => {
  const p = newPool();
  const run = p.open("a", spec());
  const pending = run.turn("sleep");
  await until(() => run.busy && calls().length === 1);
  p.close("a", "cancelled");
  expect(await pending).toEqual({ kind: "killed", reason: "cancelled" });
  expect(run.closed).toBe(true);
});

test("a run started on top of an open one for the same conversation replaces it", async () => {
  const p = newPool();
  const first = p.open("a", spec());
  await first.turn("hi");
  const second = p.open("a", spec(["--resume", "s-1"]));
  expect(first.closed).toBe(true);
  expect(p.get("a")).toBe(second);
});
