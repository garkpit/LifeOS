/**
 * settings.ts — Relay+ Phase 3: the settings the principal changes from the phone (ISC-29–35).
 *
 * They live in USER/RELAY/state/chat-settings.json (0600), beside the bridge's state and never in bridge-config.json,
 * and the texting guard refuses any write to them from a texting session (texting-guard-core SECRET_PATH_RE): only the
 * bridge's own menu changes them. The bridge answers /settings, /set and /voice itself; the assistant never sees them.
 *
 * Only settings that change how an answer is made are here. Anything that widens what a text can do (tools, approvals,
 * who may text, own channels, the countersign, the speech-to-text address) is never offered and is refused by name:
 * it is changed at the computer. Menus and command words follow Relayer's chat-settings.ts (garkpit/Relayer, MIT).
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export type Model = "opus" | "sonnet" | "haiku";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type VoiceMode = "off" | "on" | "once";

export interface ChatSettings {
  model: Model;
  effort: Effort;
  /** Phase 7: ask which model a background agent runs on, or always use the default below. */
  agentPicker: "ask" | "default";
  agentDefault: "opus-high" | "opus-medium" | "sonnet-medium" | "sonnet-low" | "haiku-low";
  voice: VoiceMode;
  voiceEngine: "elevenlabs" | "fish";
  /** Desk hooks run in text sessions (memory, format, reviews); off is faster. The texting guard runs either way. */
  deskHooks: boolean;
  keepReadyMinutes: 0 | 5 | 15 | 60 | 240;
  timesIn: boolean;
  timesOut: boolean;
}

export const DEFAULT_SETTINGS: Readonly<ChatSettings> = Object.freeze({
  model: "opus", effort: "medium", agentPicker: "ask", agentDefault: "opus-high", voice: "off", voiceEngine: "elevenlabs",
  deskHooks: true, keepReadyMinutes: 15, timesIn: true, timesOut: true,
});

type Key = keyof ChatSettings;
export interface SettingOption { word: string; label: string; value: ChatSettings[Key] }
export interface Setting { key: Key; name: string; title: string; about: string; options: SettingOption[] }

const ON_OFF: SettingOption[] = [{ word: "on", label: "on", value: true }, { word: "off", label: "off", value: false }];

export const SETTINGS: readonly Setting[] = [
  { key: "model", name: "model", title: "Model", about: "Which Claude answers your texts. Sonnet and Haiku answer faster and think less deeply.",
    options: (["opus", "sonnet", "haiku"] as const).map((m) => ({ word: m, label: m[0]!.toUpperCase() + m.slice(1), value: m })) },
  { key: "effort", name: "effort", title: "Thinking", about: "How hard it thinks before answering. Lower is faster; high and above can take much longer.",
    options: (["low", "medium", "high", "xhigh", "max"] as const).map((e) => ({ word: e, label: e, value: e })) },
  { key: "agentPicker", name: "agentpicker", title: "Agent picker", about: "When a task goes to a background agent: ask which model it runs on, or always use the agent default.",
    options: [{ word: "ask", label: "ask", value: "ask" }, { word: "default", label: "use default", value: "default" }] },
  { key: "agentDefault", name: "agentdefault", title: "Agent default", about: "The model and effort a background agent runs on unless you pick another.",
    options: (["opus-high", "opus-medium", "sonnet-medium", "sonnet-low", "haiku-low"] as const).map((a) => ({ word: a, label: a.replace("-", " "), value: a })) },
  { key: "voice", name: "voice", title: "Voice replies", about: "A spoken copy of each reply: always, never, or just the next one.",
    options: (["off", "on", "once"] as const).map((v) => ({ word: v, label: v, value: v })) },
  { key: "voiceEngine", name: "voiceengine", title: "Voice engine", about: "Who speaks the voice replies: ElevenLabs, or Fish on its free model.",
    options: [{ word: "elevenlabs", label: "ElevenLabs", value: "elevenlabs" }, { word: "fish", label: "Fish", value: "fish" }] },
  { key: "deskHooks", name: "hooks", title: "Desk hooks", about: "Whether your Claude Code hooks (memory, reply format, reviews) run for texts. Off is faster. The texting guard runs either way.", options: ON_OFF },
  { key: "keepReadyMinutes", name: "keepready", title: "Kept ready", about: "How long the conversation stays started after your last text, so the next answer does not wait for a start-up.",
    options: [{ word: "0", label: "not kept", value: 0 }, { word: "5", label: "5 min", value: 5 }, { word: "15", label: "15 min", value: 15 }, { word: "60", label: "1 hour", value: 60 }, { word: "240", label: "4 hours", value: 240 }] },
  { key: "timesIn", name: "times", title: "Time on your texts", about: "Whether each text reaches the assistant with when it was sent and how long since the last one. It has no clock of its own.", options: ON_OFF },
  { key: "timesOut", name: "replytimes", title: "Time on replies", about: "Whether each reply starts with a line saying when it was sent.", options: ON_OFF },
];

/** Asked for by name from the phone and always refused: each widens what a text can do (ISC-31). */
export const COMPUTER_ONLY = ["tools", "allowedtools", "approve", "approvals", "allowfrom", "chatfrom", "ownchannels", "countersign", "stt", "sttaddress", "transcriber", "mcp", "mcpservers", "guard", "settings"];

export const findSetting = (name: string): Setting | undefined => SETTINGS.find((s) => s.name === name.toLowerCase());

/** Only known keys with listed values survive a read; anything else falls back to its default. */
export function validSettings(raw: unknown): ChatSettings {
  const out: ChatSettings = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== "object") return out;
  for (const s of SETTINGS) {
    const v = (raw as Record<string, unknown>)[s.key];
    if (s.options.some((o) => o.value === v)) (out as unknown as Record<string, unknown>)[s.key] = v;
  }
  return out;
}

export class SettingsStore {
  constructor(readonly path: string) {}
  read(): ChatSettings {
    try { return existsSync(this.path) ? validSettings(JSON.parse(readFileSync(this.path, "utf8"))) : { ...DEFAULT_SETTINGS }; }
    catch { return { ...DEFAULT_SETTINGS }; }
  }
  /** Writes the whole file, 0600, through a rename so a reader never sees half of it. */
  write(next: ChatSettings): void {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(validSettings(next), null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}

export function currentLabel(s: Setting, settings: ChatSettings): string {
  const v = settings[s.key];
  return s.options.find((o) => o.value === v)?.label ?? String(v);
}

export type SettingsCommand =
  | { kind: "overview" }
  | { kind: "detail"; name: string }
  | { kind: "set"; name: string; word: string }
  | { kind: "help-set" };

/** `/settings`, `/settings <name>`, `/set <name> <choice>`, `/voice [on|off|once]`; a `@bot` suffix is dropped. Anything else: null. */
export function parseSettingsCommand(text: string): SettingsCommand | null {
  const words = text.trim().split(/\s+/);
  const command = (words[0] ?? "").toLowerCase().replace(/@\w+$/, "");
  if (command === "/settings") return words.length === 1 ? { kind: "overview" } : words.length === 2 ? { kind: "detail", name: words[1]! } : null;
  if (command === "/set") return words.length === 3 ? { kind: "set", name: words[1]!, word: words[2]! } : words.length < 3 ? { kind: "help-set" } : null;
  if (command === "/voice") return words.length === 1 ? { kind: "detail", name: "voice" } : words.length === 2 ? { kind: "set", name: "voice", word: words[1]! } : null;
  return null;
}

/** Callback data for menu buttons: the s: namespace beside confirm:yes|no, never over Telegram's 64 bytes (ISC-34). */
export const SETTINGS_DATA = {
  overview: "s:o",
  detail: (name: string) => `s:d:${name}`,
  set: (name: string, word: string) => `s:v:${name}:${word}`,
};
export function parseSettingsData(data: string | undefined): SettingsCommand | null {
  if (!data?.startsWith("s:")) return null;
  if (data === SETTINGS_DATA.overview) return { kind: "overview" };
  const d = /^s:d:([a-z]+)$/.exec(data);
  if (d) return { kind: "detail", name: d[1]! };
  const v = /^s:v:([a-z]+):([a-z0-9-]+)$/.exec(data);
  return v ? { kind: "set", name: v[1]!, word: v[2]! } : null;
}

export interface Button { text: string; callback_data: string }
export interface Menu { text: string; buttons: Button[][] }

export function overviewMenu(settings: ChatSettings, first?: string): Menu {
  return {
    text: `${first ? `${first}\n\n` : ""}Settings for texted answers. Tap one to change it.`,
    buttons: SETTINGS.map((s) => [{ text: `${s.title}: ${currentLabel(s, settings)}`, callback_data: SETTINGS_DATA.detail(s.name) }]),
  };
}

export function detailMenu(s: Setting, settings: ChatSettings, first?: string): Menu {
  const now = currentLabel(s, settings);
  const options = s.options.map((o) => ({ text: o.label === now ? `✓ ${o.label}` : o.label, callback_data: SETTINGS_DATA.set(s.name, o.word) }));
  const rows: Button[][] = [];
  for (let i = 0; i < options.length; i += 3) rows.push(options.slice(i, i + 3));
  rows.push([{ text: "‹ All settings", callback_data: SETTINGS_DATA.overview }]);
  return { text: `${first ? `${first}\n\n` : ""}${s.title}: ${now}\n\n${s.about}`, buttons: rows };
}

export interface SettingChange { key: Key; name: string; from: unknown; to: unknown }

/** What a command does: the menu to show, and the change it made, if any. Nothing here sends; the caller does. */
export function runSettingsCommand(cmd: SettingsCommand, store: SettingsStore): { menu: Menu; change?: SettingChange; refused?: string } {
  const settings = store.read();
  if (cmd.kind === "overview") return { menu: overviewMenu(settings) };
  if (cmd.kind === "help-set") return { menu: overviewMenu(settings, "To change one: /set <name> <choice>, or tap it below.") };
  const name = cmd.name.toLowerCase();
  if (COMPUTER_ONLY.includes(name)) {
    return { menu: overviewMenu(settings, `“${cmd.name}” can only be changed at the computer, never from a text.`), refused: name };
  }
  const s = findSetting(name);
  if (!s) return { menu: overviewMenu(settings, `There's no setting called “${cmd.name}”.`) };
  if (cmd.kind === "detail") return { menu: detailMenu(s, settings) };
  const option = s.options.find((o) => o.word === cmd.word.toLowerCase());
  if (!option) return { menu: detailMenu(s, settings, `“${cmd.word}” isn't one of the choices.`) };
  const from = settings[s.key];
  if (from === option.value) return { menu: detailMenu(s, settings, `Already ${option.label}.`) };
  const next = { ...settings, [s.key]: option.value } as ChatSettings;
  store.write(next);
  return { menu: detailMenu(s, next, `Saved: ${s.title} is now ${option.label}. Used from your next message.`), change: { key: s.key, name: s.name, from, to: option.value } };
}

/** The commands Telegram lists in the bot's menu (setMyCommands, ISC-36). */
export const BOT_COMMANDS = [
  { command: "settings", description: "Model, thinking, voice and other settings" },
  { command: "voice", description: "Voice replies: on, off or once" },
];
