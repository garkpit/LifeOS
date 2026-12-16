/**
 * Relay+ (2026-12-13 audit): the real per-conversation queue in handler.ts (handleTurn), and the 👀 receipt beside it.
 * The burst test in engine.test.ts drives the warm engine with its own copy of the queue; this one drives
 * handleMessage itself. Every id is made up; the record goes to a stub sink and the store to a temp folder.
 */
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationStore } from "./conversation.ts";
import { FOLLOW_UP_NOTE, handleMessage, type HandlerDependencies, type IncomingMessage } from "./handler.ts";
import { setSinksForTest } from "./record.ts";

const HANDLE = "tg:4242";
const SPACE = { id: `Telegram;-;${HANDLE}`, type: "direct" };
const restoreSinks = setSinksForTest({ append: () => undefined, alert: () => undefined });
afterAll(() => restoreSinks());

let dir: string;
let n = 0;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "relay-queue-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const text = (body: string): IncomingMessage => ({
  id: `4242:${++n}`, sender: { id: HANDLE, service: "Telegram" }, direction: "inbound", timestamp: new Date(), content: { type: "text", text: body },
});

/** Deps whose ask() waits until the test releases it, so a text can arrive while the one before it is still running. */
function harness(over: Partial<HandlerDependencies> = {}) {
  const asked: string[] = [];
  const sent: string[] = [];
  const logs: { event: string; data?: Record<string, unknown> }[] = [];
  const pending: ((reply: string) => void)[] = [];
  const deps: HandlerDependencies = {
    store: new ConversationStore(dir),
    allowFrom: [HANDLE],
    admit: (_sender, body) => ({ prompt: body }),
    ask: (_sender, prompt) => { asked.push(prompt); return new Promise((resolve) => pending.push((reply) => resolve({ text: reply }))); },
    attachment: async () => ({ prompt: "" }),
    send: async (body) => { sent.push(body); return { id: `4242:${1000 + sent.length}` }; },
    typing: async () => undefined,
    log: (event, data) => logs.push({ event, ...(data ? { data } : {}) }),
    ...over,
  };
  const answer = async (reply: string) => {
    for (let i = 0; i < 200 && !pending.length; i++) await Bun.sleep(5);
    pending.shift()!(reply);
  };
  return { deps, asked, sent, logs, answer };
}

test("a text that arrives while the previous reply is still running is queued, then answered on its own; so is a third", async () => {
  const h = harness();
  const first = handleMessage(SPACE, text("what's the capital of France?"), h.deps);
  await Bun.sleep(20);
  const second = handleMessage(SPACE, text("and of Spain?"), h.deps);
  const third = handleMessage(SPACE, text("and of Italy?"), h.deps);
  await Bun.sleep(20);
  expect(h.asked).toEqual(["what's the capital of France?"]); // the others wait their turn, never steered in
  expect(h.logs.filter((l) => l.event === "queued_followup")).toHaveLength(2);
  await h.answer("Paris.");
  await h.answer("Madrid.");
  await h.answer("Rome.");
  await Promise.all([first, second, third]);
  expect(h.sent).toEqual(["Paris.", "Madrid.", "Rome."]);
  expect(h.asked[1]).toBe(`and of Spain?${FOLLOW_UP_NOTE}`);
  expect(h.asked[2]).toBe(`and of Italy?${FOLLOW_UP_NOTE}`);
  expect(h.logs.filter((l) => l.event === "replied")).toHaveLength(3);
});

test("two texts arriving together are both answered, in order, each exactly once", async () => {
  const h = harness();
  const a = handleMessage(SPACE, text("first question here"), h.deps);
  const b = handleMessage(SPACE, text("second question here"), h.deps);
  await h.answer("one");
  await h.answer("two");
  await Promise.all([a, b]);
  expect(h.sent).toEqual(["one", "two"]);
});

test("the 👀 never holds up the reply, and a failed 👀 is logged with its cause, not fatal", async () => {
  let ackSettled = false;
  const h = harness({
    ack: () => new Promise((_, reject) => setTimeout(() => { ackSettled = true; reject(new Error("telegram setMessageReaction: timeout: TimeoutError: The operation timed out.")); }, 150)),
  });
  const turn = handleMessage(SPACE, text("are you there?"), h.deps);
  await h.answer("Yes.");
  for (let i = 0; i < 100 && !h.sent.length; i++) await Bun.sleep(2);
  expect(h.sent).toEqual(["Yes."]);
  expect(ackSettled).toBe(false); // the reply went out while the 👀 was still in flight
  await turn;
  expect(h.logs).toContainEqual({ event: "ack_failed", data: { error: expect.stringContaining("timeout") } });
});
