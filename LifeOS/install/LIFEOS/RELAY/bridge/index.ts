#!/usr/bin/env bun
/**
 * The Tex bridge: iMessage in, a full-capability headless DA session (guarded by hooks/TextingGuard.hook.ts), the
 * reply out on the same thread. The session logic lives in session.ts and the per-message flow in handler.ts; this
 * file only connects them to a transport, chosen by `transport` in the bridge config:
 *
 *   linq    Linq webhooks → the lifeos-tex Worker's inbox → this process over one WebSocket (inbox-link.ts);
 *           replies through Linq's REST API (linq.ts). Relay ISA F28.
 *   photon  (default until F28's cutover) Photon Spectrum's gRPC stream through spectrum-ts. ISC-9 guard: refuses
 *           the production project while Hermes' photon plugin is still enabled (single-consumer rule).
 *   telegram  for a principal without iMessage: one Telegram bot, long-polled with getUpdates (telegram.ts); the
 *           token is LIFEOS_RELAY_TELEGRAM_BOT_TOKEN in the install .env. A second bridge on the same bot exits.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { Spectrum, markdown, text, typing } from "spectrum-ts";
import { imessage } from "spectrum-ts/providers/imessage";
import { CHAT_SETTINGS, replyTimeLine, stampInbound, stampOutbound } from "./session.ts";
import { handleSettingsUpdate, registerCommands } from "./tg-settings.ts";
import { admit, askDA, confirmIsOpen, enableWarmRuns, forgetSession, heldSummary, ingestAttachment, invariant, loadConfig, loadEnv, log, onBackgroundReport, pinnedAllowFrom, safeHistoryText, serviceRatchet, STATE, CONFIG } from "./session.ts";
import { HELD_ACTION_MARK, stripTerminalCodes, type IncomingMessage, type MessageSpace } from "./handler.ts";
import { auditFact, LinqClient, linqVoiceClient, mapEvent } from "./linq.ts";
import { InboxLink } from "./inbox-link.ts";
import { bridgeToken } from "../worker/deploy.ts";
import { callTranscript, callTurn } from "./call-turns.ts";
import { countBridges, HEALTH_PROMPT, HEALTH_SENDER, startHealthCheck, writeHealthEvent } from "./health.ts";
import { synthesizeSpeech } from "./voice.ts";
import { remoteLinks } from "./remote-links.ts";
import { ReplyStream, type ReplyStreamLike } from "./stream.ts";
import { CONVERSATIONS, ConversationStore, recordSend } from "./conversation.ts";
import { syncContactChannels } from "./contacts-sync.ts";
import { handleMessage } from "./handler.ts";
import { closeLostTurns, followGuardLog, useWorkerSinks } from "./record.ts";
import { routeWorkflowTapback, spawnResume } from "./workflow-tapback.ts";
import { chatReply, groupChatReply, namesDA } from "./chat.ts";
import { identify } from "./identity.ts";
import { loadValidRings, ringOfHandle } from "../../RINGS/policy.ts";
import { loadRecords } from "../../PEOPLE/query.ts";

/** Relay F34 ISC-420: a sender's Security Rings ring for the record; any failure is Ring 3. */
function ringOfSender(handle: string): number {
  try { return ringOfHandle(handle, loadValidRings(), loadRecords()); } catch { return 3; }
}
import { hydrateConversation, providerClient } from "./provider-context.ts";
import { remoteClient, sendNativeVoice } from "./voice-send.ts";
import { HerdrMirror } from "./herdr.ts";
import { PrincipalThread, PrincipalThreadHandle, THREAD_ROOT, redactSecrets, resolvePrincipalThread } from "./thread.ts";
import { inferenceSummarizer } from "./compactor.ts";
import { exitWhenOrphaned } from "./orphan.ts";
import { relaySend } from "./send.ts";
import { ACK_TIMEOUT_MS, asDirect, ChatLanes, chatOf, mapUpdate, principalOnlyGroup, replyMarkup, scopeClaimsToBot, textPieces, TELEGRAM_TOKEN_ENV, TelegramClient, TG_HANDLE, updateSender, type Mapped } from "./telegram.ts";

/** Relay F31: the principal's own number (or, on Telegram, their tg: handle), where a reply from someone {{DA_NAME}} texted is forwarded. */
function ownNumber(): string | undefined { return cfg.allowFrom.find(n => /^\+\d{8,15}$/.test(n)) ?? (transport === "telegram" ? cfg.allowFrom.find(n => TG_HANDLE.test(n)) : undefined); }
/** Relay F31 / ISC-423: the People name for any handle (phone in any format, email, thread id); unresolved is undefined. */
const nameFor = (sender: string): string | undefined => identify(sender)?.name;

const cfg = loadConfig();
try { log("contacts_synced", syncContactChannels({ configPath: CONFIG })); }
catch (error) { log("contacts_sync_failed", { error: error instanceof Error ? error.message : "Contact sync failed" }); }
const transportName = (cfg as { transport?: string }).transport;
const transport: "linq" | "photon" | "telegram" = transportName === "linq" ? "linq" : transportName === "telegram" ? "telegram" : "photon";
if (transport === "photon") invariant(cfg.projectId && cfg.projectSecret, "PHOTON_PROJECT_ID / PHOTON_PROJECT_SECRET missing from ~/.claude/.env");

if (transport === "photon" && cfg.projectId === cfg.prodProjectId) {
  const hermesCfg = join(homedir(), ".hermes/config.yaml");
  if (existsSync(hermesCfg)) {
    const yaml = readFileSync(hermesCfg, "utf8");
    const enabledBlock = yaml.split(/^plugins:/m)[1] ?? "";
    if (/^\s*-\s*platforms\/photon\s*$/m.test(enabledBlock.split(/^\s*disabled:/m)[0] ?? "")) {
      log("refuse_start", { reason: "production project while Hermes photon plugin enabled" });
      process.exit(1);
    }
  }
}

mkdirSync(STATE, { recursive: true });
log("bridge_starting", { transport, ...(transport === "photon" ? { projectId: cfg.projectId.slice(0, 8) } : {}), pid: process.pid, tools: "full", guard: "TextingGuard", allowFromCount: cfg.allowFrom.length, chatFromCount: cfg.chatFrom.length, countersign: !!cfg.countersignSha256, tap: !!cfg.approve?.enabled, allowFromPin: pinnedAllowFrom().state });
// Relay F25: a restart that kills RelayHost must not leave this bridge running beside the new one.
exitWhenOrphaned(log);

// Relay F21: STATVS writes run on a worker thread (ISC-282); texts cut off by the last stop get their outcome
// (ISC-283); guard decisions reach STATVS through the bridge, since the guard hook imports only its core (ISC-270).
useWorkerSinks();
closeLostTurns();
followGuardLog();
setInterval(() => { followGuardLog(); }, 5_000).unref();

// Tex F19 (ISC-244): every record the bridge writes reaches the principal thread when it is written. The hook is
// called only after both are set up below, and principalMemory.recorded never throws into a send.
const conversations: ConversationStore = new ConversationStore(CONVERSATIONS, (sender, thread, message) => principalMemory.recorded(conversations, sender, thread, message));
const herdr = new HerdrMirror({ stateDir: STATE });
// Tex F18: the bridge is the thread's single writer. It takes the lock now and runs the Haiku compactor queue
// in-process; if the Thread CLI holds the lock (a backfill), texts fall back to the delivered-history block until it exits.
const principal = resolvePrincipalThread(cfg.ownChannels.numbers, conversations);
const principalMemory = new PrincipalThreadHandle(
  principal,
  dir => PrincipalThread.open({ dir, summarizer: inferenceSummarizer(), onError: error => log("thread_compaction_failed", { error: String(error).slice(0, 200) }) }),
  (event, data) => log(event, data ?? {}),
  THREAD_ROOT,
  // The bridge resolves the thread once, here; the marker lets the memory reviewer read this same log (ISC-246).
  { writeActiveMarker: true },
);
if (principal) {
  principalMemory.forTurn(principal.sender, principal.thread);
  // Catch up on startup (ISC-249): records written while the bridge was down or on older code reach the thread now,
  // not at the next text.
  const swept = principalMemory.sweep(conversations);
  log("thread_startup_sweep", swept);
} else log("thread_unavailable", { reason: "ownChannels.numbers must name exactly one line" });
process.on("exit", () => principalMemory.close());
const ratchet = serviceRatchet();
// Relay F26: one real turn through this process's own spawn path, two minutes after start and then hourly.
startHealthCheck({
  ask: () => { forgetSession(HEALTH_SENDER); return askDA(HEALTH_SENDER, HEALTH_PROMPT, cfg, { oneShot: true }); },
  bridges: countBridges, emit: writeHealthEvent, log,
});

/** What a transport does for one inbound message; everything else the handler needs is the same on every transport. */
interface TransportOps {
  send: (body: string, rich: boolean) => Promise<{ id: string; timestamp?: Date } | undefined>;
  typing: (state: "start" | "stop") => Promise<unknown>;
  react: (m: IncomingMessage, emoji: string) => Promise<unknown>;
  ack: (m: IncomingMessage) => Promise<undefined>;
  sendVoice: (body: string) => Promise<{ id: string; timestamp?: Date } | undefined>;
  hydrate?: (sender: string, thread: string, messageId: string) => Promise<{ replyTo?: string; count: number }>;
  /** Relay F32: a group's active members, read live for every group text so a newly added stranger is seen at once. */
  groupMembers?: () => Promise<string[]>;
  /** Relay+ (ISC-23): a reply that streams in, where the transport can edit a message it sent (Telegram). */
  stream?: () => ReplyStreamLike;
  /** Relay+ (ISC-37, ISC-30): time line on the prompt, and the phone's voice setting. */
  stampPrompt?: (prompt: string) => string;
  voiceMode?: () => "off" | "on" | "once";
  voiceOnceUsed?: () => void;
}

// Never await a task here: the loop must keep receiving so a follow-up, a "stop", or a second
// thread is seen while a long task runs (F8 ISC-77). handleMessage serializes per thread itself.
function dispatch(space: MessageSpace, message: IncomingMessage, ops: TransportOps): void {
  void handleMessage(space, message, {
      store: conversations, allowFrom: cfg.allowFrom, chatFrom: cfg.chatFrom,
      admit: (sender, body) => admit(sender, body, cfg, Date.now(), space.id),
      ask: (sender, prompt, context) => askDA(sender, prompt, cfg, { ...context, memory: principalMemory.forTurn(sender, context.thread) }),
      chat: (_sender, history, body, who) => chatReply(who, history, body),
      groupChat: (history, body, people) => groupChatReply(history, body, people),
      identify,
      namesDA,
      ringOf: ringOfSender,
      ...(ops.groupMembers ? { groupMembers: ops.groupMembers } : {}),
      herdr,
      // A Telegram photo carries its caption on the content (telegram.ts); the other transports never set one.
      attachment: (sender, content) => ingestAttachment(sender, content, typeof content?.caption === "string" ? content.caption : ""),
      confirmOpen: sender => confirmIsOpen(sender, cfg),
      serviceRatchet: ratchet,
      heldAction: sender => heldSummary(sender, cfg),
      safeHistoryText: body => safeHistoryText(body, cfg),
      sweep: () => { principalMemory.sweep(conversations); },
      workflowTapback: (sender, thread, content) => routeWorkflowTapback(sender, thread, content, conversations, { resume: runId => spawnResume(runId, log) }),
      ...(ops.hydrate ? { hydrate: ops.hydrate } : {}),
      ...(ops.stream ? { stream: ops.stream } : {}),
      ...(ops.stampPrompt ? { stampPrompt: ops.stampPrompt } : {}),
      ...(ops.voiceMode ? { voiceMode: ops.voiceMode } : {}),
      ...(ops.voiceOnceUsed ? { voiceOnceUsed: ops.voiceOnceUsed } : {}),
      send: ops.send,
      remoteLinks,
      typing: ops.typing, log,
      react: ops.react,
      sendVoice: ops.sendVoice,
      ack: ops.ack,
      nameFor,
      forwardToPrincipal: async (body) => {
        const to = ownNumber();
        if (!to) throw new Error("no own number to forward to");
        const r = await relaySend({ to, body, origin: "relay-reply" });
        if (!r.ok) throw new Error(r.message.slice(0, 200));
      },
  }).catch(e => log("task_error", { error: String(e).slice(0, 500) }));
}

if (transport === "linq") {
  // Relay F28. The inbox URL lives in the 0600 bridge config, the Linq API key in .env, and the bridge token in the
  // login Keychain, where the Worker's deploy script minted it.
  const env = loadEnv();
  const linqCfg = (cfg as { linq?: { inboxUrl?: string } }).linq ?? {};
  const token = bridgeToken();
  invariant(!!env.LINQ_API_KEY, "LINQ_API_KEY missing from ~/.claude/.env");
  invariant(!!token, "the Tex bridge token is missing from the Keychain (bun LIFEOS/RELAY/worker/deploy.ts secrets)");
  invariant(typeof linqCfg.inboxUrl === "string" && /^wss:\/\//.test(linqCfg.inboxUrl), "linq.inboxUrl must be the Worker's wss:// /bridge URL");
  const linq = new LinqClient({ apiKey: env.LINQ_API_KEY });
  const link = new InboxLink({ url: linqCfg.inboxUrl, token, log }).start();
  const principalNumber = cfg.ownChannels.numbers[0] ?? "";
  for await (const event of link.events()) {
    try {
      // Relay F29: a request spoken on a call runs like a text on {{PRINCIPAL_NAME}}'s thread; its answer goes back to the call.
      const turn = callTurn(event, principalNumber);
      if (turn) {
        dispatch(turn.space, turn.message, {
          send: async (body) => {
            if (!link.send({ type: "call_result", call_id: turn.callId, text: body })) throw new Error("inbox not connected");
            return { id: `call-${crypto.randomUUID()}`, timestamp: new Date() };
          },
          typing: async () => undefined,
          react: async () => undefined,
          ack: async () => undefined,
          sendVoice: async () => undefined,
        });
      }
      const transcript = callTranscript(event, principalNumber);
      if (transcript) {
        conversations.record(transcript.sender, transcript.thread, transcript.message);
        principalMemory.sweep(conversations);
        // Relay F33 ISC-414: the words go on the record; the passphrase is already a placeholder in them (call-core.ts).
        log("call_transcript_recorded", { chars: transcript.message.text.length, text: transcript.message.text });
      }
      const fact = auditFact(event);
      if (fact) log(fact.event, fact.data);
      for (const { space, message } of mapEvent(event)) {
        // A caption sent with a photo arrives as a second part (`<id>#1`); Linq tapbacks and receipts go to the message.
        const linqId = message.id.replace(/#\d+$/, "");
        dispatch(space, message, {
          send: (body, rich) => linq.sendText(space.chatId, body, undefined, rich),
          ...(space.type === "group" ? { groupMembers: () => linq.chatMembers(space.chatId) } : {}),
          typing: state => linq.typing(space.chatId, state),
          react: async (m, emoji) => {
            if (m.id !== message.id) throw new Error("react unavailable");
            await linq.react(linqId, emoji);
          },
          // 👀 + read receipt at receipt (F8 ISC-78), once per message, never per part.
          ack: async (m) => {
            if (m.id !== message.id || message.id !== linqId) return undefined;
            void linq.markRead(space.chatId).catch(() => {});
            await linq.react(linqId, "👀");
            return undefined;
          },
          sendVoice: async (body) => {
            const { buffer } = await synthesizeSpeech(body);
            return sendNativeVoice(linqVoiceClient(linq) as Parameters<typeof sendNativeVoice>[0], space.chatId, buffer);
          },
        });
      }
    } catch (e) {
      log("loop_error", { error: String(e).slice(0, 500) });
    }
    // The conversation store has claimed each message by now, so a replay after a crash is recognised as a duplicate.
    link.ack(event.event_id);
  }
}

if (transport === "telegram") {
  const env = loadEnv();
  const token = env[TELEGRAM_TOKEN_ENV] ?? "";
  invariant(!!token, `${TELEGRAM_TOKEN_ENV} missing from the install .env`);
  invariant(cfg.allowFrom.some(h => TG_HANDLE.test(h)), "allowFrom must name the principal's Telegram handle, tg:<numeric user id>");
  const tg = new TelegramClient({ token, log });
  const bot = await tg.me();
  scopeClaimsToBot(conversations, bot.id);
  await registerCommands({ tg, log });
  log("stream_connected", { transport });
  // Relay+ (ISC-11, ISC-16): runs stay warm between texts, and a background task's report (a result no text asked
  // for) goes to the conversation it belongs to as a new message, through the same redaction and record as a reply.
  enableWarmRuns();
  onBackgroundReport((meta, raw) => {
    if (!meta.thread || !TG_HANDLE.test(meta.sender)) { log("background_report_dropped", { reason: "not a Telegram conversation" }); return; }
    const chatId = meta.sender.slice("tg:".length);
    const body = stripTerminalCodes(redactSecrets(raw));
    if (!body.trim()) return;
    void recordSend(conversations, meta.sender, meta.thread, body, "reply", () => {
      const { text, markup } = replyMarkup(stampOutbound(chatId, body), HELD_ACTION_MARK);
      return tg.sendText(chatId, text, true, markup);
    }).then(() => log("background_report_sent", { chars: body.length }), (e) => log("background_report_failed", { error: String(e).slice(0, 160) }));
  });
  // Telegram delivers an album (several photos sent at once) as one message per photo, all with the same
  // media_group_id. They are held ALBUM_WAIT_MS after the last one arrives, then handed over as ONE message that
  // carries every file (content.more), so the DA reads all of them before it answers.
  const ALBUM_WAIT_MS = 2000;
  const albums = new Map<string, { items: Mapped[]; timer?: ReturnType<typeof setTimeout> }>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const contentOf = (item: Mapped): any => item.message.content;
  const flushAlbum = (group: string) => {
    const album = albums.get(group);
    albums.delete(group);
    if (!album?.items.length) return;
    // The caption sits on one photo (usually the first); that one leads, the rest follow in order.
    const lead = album.items.find(i => contentOf(i)?.caption) ?? album.items[0]!;
    const rest = album.items.filter(i => i !== lead);
    const merged: Mapped = { ...lead, message: { ...lead.message, content: { ...contentOf(lead), more: rest.map(contentOf) } } };
    log("telegram_album", { count: album.items.length });
    lanes.run(merged.space.chatId, () => handleTgItem(merged));
  };
  const lanes = new ChatLanes((error) => log("loop_error", { error: String(error).slice(0, 500) }));
  const handleTgItem = async (input: Mapped) => {
    let item = input;
    // A group that holds only the principal and this bot is the principal's direct line; any other group stays a
    // group, and handler.ts drops it (the Bot API cannot list a group's members).
    if (item.space.type === "group") {
      const privateGroup = await principalOnlyGroup(tg, item.space.chatId, item.message.sender?.id ?? "", cfg.allowFrom);
      log("telegram_group", { private: privateGroup });
      if (privateGroup) item = asDirect(item);
    }
    const { space, message } = item;
    const inner = contentOf(item)?.type === "reply" ? contentOf(item).content : contentOf(item);
    // A reply to a photo or file quotes it, so the principal sees which one each answer is about.
    const quoteId = inner?.type === "attachment" ? Number(message.id.split(":").pop()) || undefined : undefined;
    const receivedAt = new Date();
    dispatch(space, message, {
      // A held action, or a yes/no question the DA marked (session.ts), gets ✅ / ❌ buttons; mapUpdate reads a tap
      // as a 👍 / 👎 on that message, so the tapback rules decide it exactly as they decide a reaction.
      // Relay+ (ISC-38): every text the bridge sends here starts with its time line (menus are sent elsewhere, unstamped).
      send: (body, rich) => {
        const { text, markup } = replyMarkup(stampOutbound(space.chatId, body), HELD_ACTION_MARK);
        return tg.sendText(space.chatId, text, rich, markup, quoteId);
      },
      typing: state => tg.typing(space.chatId, state),
      // Relay+ (ISC-37): the assistant gets the text under a line saying when it was sent and the gaps around it.
      stampPrompt: (prompt) => stampInbound(space.chatId, prompt, message.timestamp, receivedAt),
      // Relay+ (ISC-30): voice replies from the phone setting; "once" turns itself off after one voice reply.
      voiceMode: () => CHAT_SETTINGS.read().voice,
      voiceOnceUsed: () => {
        const s = CHAT_SETTINGS.read();
        if (s.voice !== "once") return;
        CHAT_SETTINGS.write({ ...s, voice: "off" });
        log("setting_changed", { who: "bridge", setting: "voice", from: "once", to: "off" });
      },
      // Relay+ (ISC-23): the reply streams into one message; the finished reply is written over it (buttons last).
      stream: () => new ReplyStream({
        header: () => replyTimeLine(space.chatId),
        send: async (text) => Number((await tg.sendText(space.chatId, text, true, undefined, quoteId)).id.split(":").pop()),
        edit: (id, text) => { const [piece] = textPieces(text, true); return tg.editText(space.chatId, id, piece!.text, piece!.entities); },
        remove: (id) => tg.deleteMessage(space.chatId, id),
        complete: (id, body) => { const { text, markup } = replyMarkup(body, HELD_ACTION_MARK); return tg.replaceText(space.chatId, id, text, true, markup); },
        ref: (id) => `${space.chatId}:${id}`,
        log,
      }),
      react: async (m, emoji) => {
        if (m.id !== message.id || message.id.startsWith("react:")) throw new Error("react unavailable");
        await tg.react(message.id, emoji);
      },
      // 👀 on receipt (F8 ISC-78). Bots have no read receipts, so the reaction is the receipt. It stays, as on iMessage.
      // Relay+ (2026-12-13): one short attempt, no retry. A failure reaches the handler, which logs ack_failed with
      // the cause; the handler never waits on it before working on the reply.
      ack: async (m) => {
        if (m.id !== message.id || message.id.startsWith("react:")) return undefined;
        await tg.react(message.id, "👀", { timeoutMs: ACK_TIMEOUT_MS, retries: 0 });
        return undefined;
      },
      sendVoice: async (body) => {
        const { buffer, mimeType } = await synthesizeSpeech(body, { engine: CHAT_SETTINGS.read().voiceEngine });
        return tg.sendFile("sendVoice", space.chatId, new Uint8Array(buffer), "voice.mp3", mimeType);
      },
    });
  };
  // Relay+ (2026-12-13 audit): the poll loop never waits on a Telegram call. Each update is handled in its chat's
  // lane: one chat's updates stay in order, and a slow settings menu, button or group check in one chat holds up
  // neither the next poll nor any other chat. Direct texts are handed to the handler at once, as before.
  for await (const update of tg.updates()) {
    lanes.run(chatOf(update), async () => {
      // Relay+ (ISC-33): /settings, /set, /voice and menu taps are the bridge's own; the assistant never sees them.
      if (await handleSettingsUpdate(update, { tg, allowFrom: cfg.allowFrom, store: CHAT_SETTINGS, log })) return;
      const sender = updateSender(update);
      const cq = update.callback_query;
      if (cq?.id) {
        // Stop the button's spinner. Only the principal's tap takes the buttons off its message; anyone else's tap is
        // dropped by the handler like any stranger's text, and the buttons stay for the principal. Neither call is
        // waited on; call() logs a failure.
        const principal = !!sender && cfg.allowFrom.includes(sender);
        const yes = cq.data === "confirm:yes";
        void tg.call("answerCallbackQuery", { callback_query_id: cq.id, ...(principal ? { text: yes ? "✅ Yes" : "❌ No" } : {}) }).catch(() => {});
        if (principal && cq.message?.chat?.id && cq.message?.message_id) {
          void tg.call("editMessageReplyMarkup", { chat_id: cq.message.chat.id, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
        }
        log("telegram_button", { choice: yes ? "yes" : "no", principal });
      }
      for (const item of mapUpdate(update, tg)) {
        const group = contentOf(item)?.type === "attachment" ? contentOf(item).group as string | undefined : undefined;
        if (group) {
          const album = albums.get(group) ?? { items: [] };
          album.items.push(item);
          if (album.timer) clearTimeout(album.timer);
          album.timer = setTimeout(() => flushAlbum(group), ALBUM_WAIT_MS);
          albums.set(group, album);
          continue;
        }
        await handleTgItem(item);
      }
    });
  }
}

const app = await Spectrum({
  projectId: cfg.projectId,
  projectSecret: cfg.projectSecret,
  providers: [imessage.config()],
});
log("stream_connected", {});
for await (const [space, message] of app.messages) {
  try {
    dispatch(space, message, {
      hydrate: (sender, thread, messageId) => hydrateConversation(providerClient(app, imessage(space).phone), conversations, sender, thread, messageId, body => safeHistoryText(body, cfg)),
      send: (body, rich) => space.send(rich ? markdown(body) : text(body)),
      typing: state => space.send(typing(state)),
      react: async (m, emoji) => {
        const msg = message as typeof message & { react?: (e: string) => Promise<unknown> };
        if (m.id !== message.id || typeof msg.react !== "function") throw new Error("react unavailable");
        await msg.react(emoji);
      },
      sendVoice: async (body) => {
        const { buffer } = await synthesizeSpeech(body);
        return sendNativeVoice(remoteClient(app, imessage(space).phone), space.id, buffer);
      },
      // 👀 tapback + read receipt at receipt (F8 ISC-78). The 👀 stays: iMessage notifies on every removed
      // reaction, and the principal does not want those notifications (2026-10-08), so no undo is returned.
      ack: async (m) => {
        const msg = message as typeof message & { react?: (e: string) => Promise<unknown> };
        if (m.id !== message.id || typeof msg.react !== "function") return undefined;
        void space.read(message).catch(() => {});
        await msg.react("👀");
        return undefined;
      },
    });
  } catch (e) {
    log("loop_error", { error: String(e).slice(0, 500) });
  }
}
