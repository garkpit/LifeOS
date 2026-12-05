/**
 * tg-settings.ts — Relay+ Phase 3: the settings menu on Telegram (ISC-33–36).
 *
 * index.ts hands every update here first. A principal's /settings, /set or /voice text, and any tap on a menu
 * button (callback data in the s: namespace), is answered by the bridge and goes no further: the assistant never
 * sees it. A tap edits the menu message in place; a typed command gets a new menu message. Anyone else's command
 * text is left for the handler (which drops strangers); anyone else's tap is answered and ignored.
 */
import type { TelegramClient } from "./telegram.ts";
import { BOT_COMMANDS, parseSettingsCommand, parseSettingsData, runSettingsCommand, type Menu, type SettingsStore } from "./settings.ts";

export interface SettingsDeps {
  tg: Pick<TelegramClient, "call" | "sendText" | "editText">;
  allowFrom: string[];
  store: SettingsStore;
  log: (event: string, data?: Record<string, unknown>) => void;
}

/** setMyCommands at start, so /settings and /voice are in the bot's command menu (ISC-36). */
export async function registerCommands(d: Pick<SettingsDeps, "tg" | "log">): Promise<void> {
  try { await d.tg.call("setMyCommands", { commands: BOT_COMMANDS }); d.log("telegram_commands_set", { count: BOT_COMMANDS.length }); }
  catch (error) { d.log("telegram_commands_failed", { error: String(error).slice(0, 160) }); }
}

const markup = (menu: Menu) => ({ inline_keyboard: menu.buttons });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyUpdate = any;

/** True when the update was a settings command or a menu tap and has been dealt with here. */
export async function handleSettingsUpdate(u: AnyUpdate, d: SettingsDeps): Promise<boolean> {
  const cq = u?.callback_query;
  if (cq) {
    const cmd = parseSettingsData(cq.data);
    if (!cmd) return false;
    const who = cq.from?.id !== undefined ? `tg:${cq.from.id}` : "";
    const principal = !cq.from?.is_bot && d.allowFrom.includes(who);
    if (!principal) { await d.tg.call("answerCallbackQuery", { callback_query_id: cq.id }).catch(() => {}); d.log("settings_tap_ignored", { principal: false }); return true; }
    const result = runSettingsCommand(cmd, d.store);
    await d.tg.call("answerCallbackQuery", { callback_query_id: cq.id, ...(result.change ? { text: "Saved" } : {}) }).catch(() => {});
    note(result, who, d);
    const chatId = String(cq.message?.chat?.id ?? "");
    const messageId = cq.message?.message_id;
    try {
      if (!chatId || typeof messageId !== "number") throw new Error("tap without its message");
      await d.tg.editText(chatId, messageId, result.menu.text, [], markup(result.menu));
    } catch (error) {
      d.log("settings_edit_failed", { error: String(error).slice(0, 120) });
      if (chatId) await d.tg.sendText(chatId, result.menu.text, false, markup(result.menu)).catch(() => {});
    }
    return true;
  }
  const m = u?.message;
  if (typeof m?.text !== "string" || m.chat?.type !== "private") return false;
  const cmd = parseSettingsCommand(m.text);
  if (!cmd) return false;
  const who = m.from?.id !== undefined ? `tg:${m.from.id}` : "";
  if (m.from?.is_bot || !d.allowFrom.includes(who)) return false;
  const result = runSettingsCommand(cmd, d.store);
  note(result, who, d);
  await d.tg.sendText(String(m.chat.id), result.menu.text, false, markup(result.menu));
  return true;
}

function note(result: ReturnType<typeof runSettingsCommand>, who: string, d: SettingsDeps): void {
  if (result.change) d.log("setting_changed", { who, setting: result.change.name, from: result.change.from, to: result.change.to });
  else if (result.refused) d.log("setting_refused", { who, setting: result.refused });
  else d.log("settings_menu", { who });
}
