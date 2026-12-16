#!/usr/bin/env bun
/**
 * fake-claude — a stand-in for the `claude` CLI in offline bridge tests. It speaks the stream-json protocol the
 * Relay+ engine uses, with event shapes taken from Claude Code 2.1.337 (spikes A–C, specs/spikes/):
 *   - one `system/init` per turn, `stream_event` text deltas, an `assistant` message, then one `result` per turn;
 *   - with --replay-user-messages, each user line is echoed (`isReplay: true`) when the turn that takes it starts;
 *   - with --input-format stream-json, lines are taken one at a time, in order, until stdin closes.
 * It writes the args, each message and a few env facts to FAKE_CLAUDE_LOG so a test can check them.
 *
 * Ported from garkpit/Relayer (MIT, relays/TelegramRelay/Tools/testing/fake-claude.ts) and rebuilt for stream-json.
 *
 * Scripted messages (after any leading time line "[Sent …]\n\n" or "[… ]\n"):
 *   sleep        hang for 60 s (timeouts, queueing behind a busy turn)
 *   crash        print to stderr and exit 1 mid-turn
 *   long         reply with about 9 000 characters
 *   bg <ms>      start a background task, answer "launched", and after <ms> report it in a turn of its own
 *   slow <ms>    stream the reply word by word, <ms> apart (streaming tests)
 *   guarded <cmd>  try a Bash call through the real texting guard (FAKE_CLAUDE_GUARD, run as the CLI runs a
 *                PreToolUse hook): "ran: <cmd>" if it allows, "held: … Run it?" if it holds, and remember the held call
 *   Approved. …  the bridge's continuation after a yes: re-issue the remembered held call, byte for byte
 *   reply <text> post <text> with the reply tool (Tex F53: tool_use, its tool_result, then the turn's own short note)
 *   ask          a reply that asks a question the DA could decide itself (Relay F52's ask check)
 *   machinery    a reply that shows a path and a command (Relay F52 ISC-549's plain-words check)
 *   Complete the original request: … / Your draft has NOT been sent … — a repair request: "repaired: <kind>"
 *   anything     "new: <text>" on the first turn of a fresh session, otherwise "continuing: <text>"
 * `--resume gone-session` fails the way the CLI does when the session no longer exists.
 */
import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("0.0.0 (stand-in Claude Code)"); process.exit(0); }
const after = (flag: string): string | null => (args.includes(flag) ? (args[args.indexOf(flag) + 1] ?? null) : null);
const resumed = after("--resume");
if (resumed === "gone-session") { console.error("No conversation found with session ID: gone-session"); process.exit(1); }
const sessionId = resumed ?? after("--session-id") ?? randomUUID();
const model = after("--model") ?? "default";
const replay = args.includes("--replay-user-messages");
const partial = args.includes("--include-partial-messages");

const emit = (o: Record<string, unknown>) => process.stdout.write(JSON.stringify({ ...o, session_id: sessionId }) + "\n");
const log = (o: Record<string, unknown>) => {
  if (!process.env.FAKE_CLAUDE_LOG) return;
  appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({
    ...o, args, pid: process.pid, cwd: process.cwd(), model,
    hasApiKey: "ANTHROPIC_API_KEY" in process.env, texting: process.env.LIFEOS_TEXTING_SESSION ?? null,
    guardOwned: process.env.LIFEOS_TEXTING_GUARD_OWNED ?? null, channel: process.env.LIFEOS_NOTIFICATION_CHANNEL ?? null,
    lane: process.env.LIFEOS_TEXTING_LANE ?? null, call: process.env.LIFEOS_TEXTING_CALL ?? null,
  }) + "\n");
};

let nth = 0;
/** Turns run one at a time, in arrival order, as the CLI does; a background report queues a turn of its own. */
let chain: Promise<void> = Promise.resolve();
const enqueue = (job: () => Promise<void>) => { chain = chain.then(job, job); return chain; };
let liveTasks = 0;

async function turn(reply: string, delayMs = 0, userText?: string): Promise<void> {
  const started = Date.now();
  emit({ type: "system", subtype: "init", model, cwd: process.cwd(), tools: ["Read", "Bash", "Agent"] });
  if (userText !== undefined && replay) emit({ type: "user", isReplay: true, message: { role: "user", content: userText } });
  if (partial) {
    emit({ type: "stream_event", event: { type: "message_start", message: { model } } });
    emit({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
    const words = reply.split(/(?<= )/);
    for (const w of words) {
      if (delayMs) await Bun.sleep(delayMs);
      emit({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: w } } });
    }
    emit({ type: "stream_event", event: { type: "content_block_stop", index: 0 } });
    emit({ type: "stream_event", event: { type: "message_stop" } });
  }
  emit({ type: "assistant", message: { role: "assistant", model, content: [{ type: "text", text: reply }] } });
  emit({ type: "result", subtype: "success", is_error: false, result: reply, duration_ms: Date.now() - started, num_turns: 1, permission_denials: [], total_cost_usd: 0 });
}

/** Tex F53: one post through the reply tool, the way the CLI streams it, then the turn's own words as a short note. */
async function replyTurn(text: string, userText: string): Promise<void> {
  const started = Date.now();
  const id = `toolu_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  emit({ type: "system", subtype: "init", model, cwd: process.cwd(), tools: ["Read", "Bash", "mcp__tex__reply"] });
  if (replay) emit({ type: "user", isReplay: true, message: { role: "user", content: userText } });
  emit({ type: "assistant", message: { role: "assistant", model, content: [{ type: "tool_use", id, name: "mcp__tex__reply", input: { text } }] } });
  emit({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "sent" }] } });
  emit({ type: "assistant", message: { role: "assistant", model, content: [{ type: "text", text: "(posted)" }] } });
  emit({ type: "result", subtype: "success", is_error: false, result: "(posted)", duration_ms: Date.now() - started, num_turns: 2, permission_denials: [], total_cost_usd: 0 });
}

/** The held call this process remembers, as a warm run's model does between turns. */
let heldCall: string | null = null;
/** One Bash call through the texting guard, the way the CLI runs a PreToolUse hook: exit 0 allows, exit 2 denies. */
function toolCall(command: string): string {
  const hook = process.env.FAKE_CLAUDE_GUARD;
  if (!hook) return "no guard configured";
  const r = spawnSync("bun", [hook, "--relay"], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, session_id: sessionId, cwd: process.cwd() }), env: process.env, encoding: "utf8" });
  if (r.status === 0) { heldCall = null; log({ ran: command }); return `ran: ${command}`; }
  heldCall = command;
  log({ denied: command, why: String(r.stderr).slice(0, 40) });
  return `held: ${String(r.stderr).split("]")[0]}]. Shall I run it?`;
}

async function answer(given: string): Promise<void> {
  // A time line (Relayer's "[Sent …]" or Relay+'s "[Thu 3 Dec …]") sits above what the person wrote; keep them apart.
  const stamped = /^\[[^\]\n]*\]\n+/.exec(given);
  const stamp = stamped ? stamped[0].trim() : null;
  const text = (stamped ? given.slice(stamped[0].length) : given).trim();
  nth++;
  log({ text, stamp, nth });
  if (text === "sleep") { await Bun.sleep(60_000); }
  if (text === "crash") { console.error("stand-in failure: something broke"); process.exit(1); }
  const bg = /^bg (\d+)$/.exec(text);
  if (bg) {
    const taskId = `task-${nth}`;
    liveTasks++;
    emit({ type: "system", subtype: "task_started", task_id: taskId, description: "stand-in background task" });
    emit({ type: "system", subtype: "background_tasks_changed" });
    await turn("launched", 0, given);
    setTimeout(() => {
      liveTasks--;
      emit({ type: "system", subtype: "task_updated", task_id: taskId, patch: { status: "completed" } });
      emit({ type: "system", subtype: "task_notification", task_id: taskId, status: "completed" });
      emit({ type: "system", subtype: "background_tasks_changed" });
      // Streamed slowly, so a test can write a text while this turn of the CLI's own is still running.
      void enqueue(() => turn(`background done: ${taskId}`, Number(process.env.FAKE_CLAUDE_BG_WORD_MS ?? 0)));
    }, Number(bg[1]));
    return;
  }
  const guarded = /^guarded (.+)$/s.exec(text);
  if (guarded) return turn(toolCall(guarded[1]!), 0, given);
  if (text.startsWith("Approved.")) return turn(heldCall ? toolCall(heldCall) : "nothing was held", 0, given);
  const post = /^reply (.+)$/s.exec(text);
  if (post) return replyTurn(post[1]!.trim(), given);
  if (text === "ask") return turn("I found two flights. Which one do you prefer, the early one or the late one?", 0, given);
  if (text === "machinery") return turn("Done. I changed /tmp/relay-fake/app/config.ts and ran `bun test` to check it.", 0, given);
  if (text.startsWith("Complete the original request:")) return turn("repaired: decided", 0, given);
  if (text.startsWith("Your draft has NOT been sent")) return turn("repaired: plain words", 0, given);
  const slow = /^slow (\d+)$/.exec(text);
  if (slow) return turn("one two three four five six seven eight", Number(slow[1]), given);
  const reply = text === "long" ? `${"word ".repeat(1200)}\n\n${"more ".repeat(600)}`.trim() : `${resumed || nth > 1 ? "continuing" : "new"}: ${text}`;
  return turn(reply, 0, given);
}

const contentOf = (line: string): string => {
  const c = (JSON.parse(line) as { message: { content: unknown } }).message.content;
  return typeof c === "string" ? c : Array.isArray(c) ? c.map((b: { text?: string }) => b?.text ?? "").join("") : String(c);
};

if (after("--input-format") === "stream-json") {
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line) { const given = contentOf(line); void enqueue(() => answer(given)); }
    }
  }
  // stdin closed: finish queued turns; a live background task keeps the process until it reports, as the CLI does.
  await chain;
  while (liveTasks > 0) { await Bun.sleep(20); await chain; }
} else {
  await answer((await Bun.stdin.text()).trim());
}
