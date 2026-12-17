/**
 * Relay+ Phase 3: the phone settings and their menu (ISC-29–36, ISC-40). Settings files live in scratch folders; the
 * Telegram side runs against FakeTelegram, with a warm fake-claude run standing in for the assistant.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMPUTER_ONLY, DEFAULT_SETTINGS, detailMenu, findSetting, overviewMenu, parseSettingsCommand, parseSettingsData, runSettingsCommand, SETTINGS, SETTINGS_DATA, SettingsStore, validSettings } from "./settings.ts";
import { handleSettingsUpdate, registerCommands } from "./tg-settings.ts";
import { mapUpdate, TelegramClient } from "./telegram.ts";
import { readDeskRules, runArgs as buildRunArgs } from "./run-spec.ts";
import { FakeTelegram, FAKE_TOKEN } from "./testing/FakeTelegram.ts";

const dir = mkdtempSync(join(tmpdir(), "relay-settings-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const freshStore = () => new SettingsStore(join(dir, `chat-settings-${++n}.json`));

describe("ISC-30: the schema and its defaults", () => {
  test("defaults: Opus at medium, ask, Opus high, voice off, hooks on, 15 min, both time lines on", () => {
    expect(DEFAULT_SETTINGS).toEqual({ model: "opus", effort: "medium", agentPicker: "ask", agentDefault: "opus-high", voice: "off", deskHooks: true, keepReadyMinutes: 15, timesIn: true, timesOut: true });
    expect(freshStore().read()).toEqual(DEFAULT_SETTINGS);
  });
  test("every setting offers its default among its choices, and the choices are the listed ones", () => {
    for (const s of SETTINGS) expect(s.options.some((o) => o.value === DEFAULT_SETTINGS[s.key])).toBe(true);
    expect(findSetting("model")!.options.map((o) => o.word)).toEqual(["opus", "sonnet", "haiku"]);
    expect(findSetting("voice")!.options.map((o) => o.word)).toEqual(["off", "on", "once"]);
    // v10 speaks only in ElevenLabs (Fish and VoiceMaster are gone), so there is no voice-engine setting.
    expect(findSetting("voiceengine")).toBeUndefined();
  });
  test("a file with unknown keys or values off the list reads as the defaults for those keys", () => {
    expect(validSettings({ model: "sonnet", effort: "turbo", tools: "Bash", allowFrom: ["tg:1"] })).toEqual({ ...DEFAULT_SETTINGS, model: "sonnet" });
    const store = freshStore();
    writeFileSync(store.path, "{not json");
    expect(store.read()).toEqual(DEFAULT_SETTINGS);
  });
  test("ISC-29: the file is written 0600 and whole", () => {
    const store = freshStore();
    store.write({ ...DEFAULT_SETTINGS, model: "haiku" });
    expect(statSync(store.path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(store.path, "utf8")).model).toBe("haiku");
    expect(existsSync(`${store.path}.tmp`)).toBe(false);
  });
});

describe("ISC-31: settings that widen what a text can do are never offered or accepted", () => {
  test("/set allowFrom … and /set tools … are refused and change nothing", () => {
    const store = freshStore();
    for (const text of ["/set allowFrom tg:999", "/set tools Bash", "/set approvals off", "/set countersign x", "/set stt http://evil", "/settings ownChannels"]) {
      const r = runSettingsCommand(parseSettingsCommand(text)!, store);
      expect(r.refused).toBeDefined();
      expect(r.change).toBeUndefined();
      expect(r.menu.text).toContain("can only be changed at the computer");
    }
    expect(existsSync(store.path)).toBe(false);
  });
  test("none of them is a setting or a menu button", () => {
    const names = SETTINGS.map((s) => s.name);
    for (const name of COMPUTER_ONLY) expect(names).not.toContain(name);
    const data = overviewMenu(DEFAULT_SETTINGS).buttons.flat().map((b) => b.callback_data).join(" ");
    for (const word of ["allowfrom", "tools", "countersign", "ownchannels", "stt"]) expect(data).not.toContain(word);
  });
});

describe("ISC-32: every run passes --model and --effort from the settings", () => {
  const GUARD = JSON.stringify({ hooks: { PreToolUse: [] } });
  test("the defaults give the Opus model and --effort medium; a changed setting gives its own", () => {
    const args = buildRunArgs({ systemPrompt: "s", model: DEFAULT_SETTINGS.model, effort: DEFAULT_SETTINGS.effort, guardSettings: GUARD, allowedTools: "Read" });
    expect(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2)).toEqual(["--model", "opus"]);
    expect(args.slice(args.indexOf("--effort"), args.indexOf("--effort") + 2)).toEqual(["--effort", "medium"]);
    const sonnet = buildRunArgs({ systemPrompt: "s", model: "sonnet", effort: "low", guardSettings: GUARD, allowedTools: "Read" });
    expect(sonnet).toContain("sonnet");
    expect(sonnet[sonnet.indexOf("--effort") + 1]).toBe("low");
  });
  test("desk hooks off: no user settings load, the guard stays, and the desk's never, ask-first and auto-mode rules come along", () => {
    const args = buildRunArgs({ systemPrompt: "s", guardSettings: GUARD, allowedTools: "Read", deskHooks: { on: false, rules: { deny: ["Bash(rm -rf ~/*)"], ask: ["Edit(~/.claude/hooks/**)"], autoMode: { hard_deny: ["Bash(mkfs*)"] } } } });
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    const settings = JSON.parse(args[args.indexOf("--settings") + 1]!);
    expect(settings.hooks).toEqual({ PreToolUse: [] });
    expect(settings.permissions.deny).toEqual(["Bash(rm -rf ~/*)"]);
    expect(settings.permissions.ask).toEqual(["Edit(~/.claude/hooks/**)"]);
    expect(settings.permissions.allow).toBeUndefined();
    expect(settings.autoMode).toEqual({ hard_deny: ["Bash(mkfs*)"] });
    const on = buildRunArgs({ systemPrompt: "s", guardSettings: GUARD, allowedTools: "Read", deskHooks: { on: true } });
    expect(on[on.indexOf("--setting-sources") + 1]).toBe("user");
    expect(on[on.indexOf("--settings") + 1]).toBe(GUARD);
  });
  test("desk rules that cannot be read with certainty are no rules at all, so desk hooks stay on", () => {
    expect(readDeskRules(JSON.stringify({ permissions: { deny: ["a"], ask: ["b"], allow: ["c"] }, autoMode: { hard_deny: ["d"] } }))).toEqual({ deny: ["a"], ask: ["b"], autoMode: { hard_deny: ["d"] } });
    expect(readDeskRules(JSON.stringify({ permissions: { deny: ["a"] } }))).toEqual({ deny: ["a"], ask: [] });
    for (const bad of [undefined, "", "{", "{}", JSON.stringify({ permissions: { deny: "a" } }), JSON.stringify({ permissions: { deny: ["a"], ask: [1] } }), JSON.stringify({ permissions: { deny: [] }, autoMode: "x" })]) expect(readDeskRules(bad)).toBeUndefined();
  });
});

describe("ISC-33/34: commands, callback data and menus", () => {
  test("commands are read exactly; anything else goes to the assistant", () => {
    expect(parseSettingsCommand("/settings")).toEqual({ kind: "overview" });
    expect(parseSettingsCommand(" /Settings@relay_bot ")).toEqual({ kind: "overview" });
    expect(parseSettingsCommand("/settings model")).toEqual({ kind: "detail", name: "model" });
    expect(parseSettingsCommand("/set model sonnet")).toEqual({ kind: "set", name: "model", word: "sonnet" });
    expect(parseSettingsCommand("/set")).toEqual({ kind: "help-set" });
    expect(parseSettingsCommand("/voice")).toEqual({ kind: "detail", name: "voice" });
    expect(parseSettingsCommand("/voice once")).toEqual({ kind: "set", name: "voice", word: "once" });
    for (const text of ["settings", "what are my /settings", "/settings one two", "/set a b c", "/voice on now", "/start", "hello"]) expect(parseSettingsCommand(text)).toBeNull();
  });
  test("callback data is in the s: namespace, at most 64 bytes, and reads back to the same command", () => {
    const all = [SETTINGS_DATA.overview, ...SETTINGS.flatMap((s) => [SETTINGS_DATA.detail(s.name), ...s.options.map((o) => SETTINGS_DATA.set(s.name, o.word))])];
    for (const data of all) { expect(data.startsWith("s:")).toBe(true); expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64); expect(parseSettingsData(data)).not.toBeNull(); }
    expect(parseSettingsData("s:v:model:sonnet")).toEqual({ kind: "set", name: "model", word: "sonnet" });
    expect(parseSettingsData("confirm:yes")).toBeNull();
    expect(parseSettingsData("s:v:model:Son net")).toBeNull();
  });
  test("mapUpdate leaves a menu tap alone (no 👍/👎), while confirm taps still map", () => {
    const tap = (data: string) => ({ update_id: 1, callback_query: { id: "1", data, from: { id: 5, is_bot: false, first_name: "J" }, message: { message_id: 9, date: 0, chat: { id: 5, type: "private" } } } });
    const client = { username: "relay_bot", download: async () => new Uint8Array() };
    expect(mapUpdate(tap(SETTINGS_DATA.set("model", "haiku")) as never, client)).toEqual([]);
    expect(mapUpdate(tap("confirm:yes") as never, client)).toHaveLength(1);
  });
  test("overview: one button per setting with its current value; detail: rows of three, ✓ on the current, ‹ All settings", () => {
    const o = overviewMenu({ ...DEFAULT_SETTINGS, model: "sonnet" });
    expect(o.buttons.length).toBe(SETTINGS.length);
    expect(o.buttons.every((row) => row.length === 1)).toBe(true);
    expect(o.buttons[0]![0]).toEqual({ text: "Model: Sonnet", callback_data: "s:d:model" });
    const d = detailMenu(findSetting("effort")!, DEFAULT_SETTINGS);
    expect(d.buttons.map((r) => r.map((b) => b.text))).toEqual([["low", "✓ medium", "high"], ["xhigh", "max"], ["‹ All settings"]]);
    expect(d.buttons.at(-1)![0]!.callback_data).toBe(SETTINGS_DATA.overview);
  });
});

describe("Telegram: the bridge answers settings itself (ISC-33–36)", () => {
  const USER = 777004;
  const OWN = `tg:${USER}`;
  let fake: FakeTelegram;
  let tg: TelegramClient;
  let child: ChildProcessWithoutNullStreams | undefined;
  const logs: { event: string; data?: Record<string, unknown> }[] = [];
  let updates: AsyncIterator<any>;
  beforeEach(() => { fake = new FakeTelegram().start(); tg = new TelegramClient({ token: FAKE_TOKEN, fetch: fake.fetcher() }); updates = tg.updates()[Symbol.asyncIterator](); logs.length = 0; });
  afterEach(async () => { child?.kill("SIGKILL"); child = undefined; await fake.stop(); });
  const deps = (store: SettingsStore) => ({ tg, allowFrom: [OWN], store, log: (event: string, data?: Record<string, unknown>) => logs.push({ event, ...(data ? { data } : {}) }) });

  /** The loop index.ts runs: settings first; whatever is left goes to a warm stand-in run, which logs each line it gets. */
  async function pump(store: SettingsStore, count: number) {
    child?.kill("SIGKILL");
    const log = join(dir, `claude-${++n}.jsonl`);
    child = spawn("bun", [join(import.meta.dir, "testing/fake-claude.ts"), "--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], { env: { ...process.env, FAKE_CLAUDE_LOG: log } as NodeJS.ProcessEnv });
    let results = 0;
    child.stdout.on("data", (b) => { results += String(b).split("\n").filter((l) => l.includes('"type":"result"')).length; });
    let passed = 0;
    // One update stream per test, as the bridge has one loop: each next() confirms the update before it.
    for (let seen = 0; seen < count; seen++) {
      const u = (await updates.next()).value;
      if (!(await handleSettingsUpdate(u, deps(store)))) { passed++; child.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: String(u.message?.text ?? "") } }) + "\n"); }
    }
    for (let i = 0; i < 100 && results < passed; i++) await Bun.sleep(20);
    return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l).text as string) : [];
  }

  test("ISC-33: /settings, /settings <name>, /set and /voice never reach the assistant; an ordinary text does", async () => {
    const store = freshStore();
    for (const t of ["/settings", "/settings effort", "/set model sonnet", "/voice once", "/set tools Bash", "what's the weather?"]) fake.userSays(USER, t);
    const reached = await pump(store, 6);
    expect(reached).toEqual(["what's the weather?"]);
    expect(store.read()).toMatchObject({ model: "sonnet", voice: "once" });
    expect(fake.sent.length).toBe(5);
    expect(fake.sent[0]!.buttons.length).toBe(SETTINGS.length);
  });

  test("a stranger's /settings is not answered here (the handler drops strangers) and changes nothing", async () => {
    const store = freshStore();
    fake.userSays(999, "/set model haiku");
    await pump(store, 1);
    expect(store.read().model).toBe("opus");
    expect(fake.sent.length).toBe(0);
  });

  test("ISC-34/35: a tap edits the menu in place, saves the file, logs setting_changed, and the next run uses the value", async () => {
    const store = freshStore();
    fake.userSays(USER, "/settings model");
    await pump(store, 1);
    const menu = fake.sent[0]!;
    expect(menu.buttons[0]).toEqual(["s:v:model:opus", "s:v:model:sonnet", "s:v:model:haiku"]);
    fake.userTaps(USER, menu.message_id, "s:v:model:haiku");
    fake.userTaps(USER, menu.message_id, "s:o");
    await pump(store, 2);
    expect(fake.sent.length).toBe(1); // both taps edited the same message
    expect(fake.edits.map((e) => e.message_id)).toEqual([menu.message_id, menu.message_id]);
    expect(fake.edits[0]!.text).toContain("Saved: Model is now Haiku. Used from your next message.");
    expect(fake.edits[0]!.buttons[0]).toEqual(["s:v:model:opus", "s:v:model:sonnet", "s:v:model:haiku"]);
    expect(fake.edits[1]!.buttons.length).toBe(SETTINGS.length);
    expect(JSON.parse(readFileSync(store.path, "utf8")).model).toBe("haiku");
    expect(logs).toContainEqual({ event: "setting_changed", data: { who: OWN, setting: "model", from: "opus", to: "haiku" } });
    const s = store.read();
    const next = buildRunArgs({ systemPrompt: "s", model: s.model, effort: s.effort, guardSettings: "{}", allowedTools: "Read" });
    expect(next[next.indexOf("--model") + 1]).toBe("haiku");
  });

  test("a stranger's tap is answered and ignored", async () => {
    const store = freshStore();
    fake.userTaps(999, 1, "s:v:model:haiku");
    await pump(store, 1);
    expect(store.read().model).toBe("opus");
    expect(fake.callbackAnswers).toBe(1);
    expect(fake.edits.length).toBe(0);
  });

  test("ISC-36: setMyCommands registers /settings and /voice", async () => {
    await registerCommands({ tg, log: () => {} });
    expect(fake.commands.map((c) => c.command)).toEqual(["settings", "voice"]);
  });
});
