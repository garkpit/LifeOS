---
project: relay-fork-telegram-plus
title: "Relay+ — PR 3160 with the best of the old bridge and Relayer"
isa_format: blueprint-pair-v1
phase: building
progress: 45/94 (97 minted, 3 dropped)
updated: 2026-12-05T07:05:00Z
plan: relay-fork-telegram-plus.html
handover: relay-fork-telegram-plus.handover.md
---

# ISA: Relay+

> **Pairing contract.** This ISA is the system of record for state, criteria (ISCs), probes, decisions, changelog and verification for the plan `relay-fork-telegram-plus.html`. The HTML owns narrative, images and presentation. IDs are minted here only, never renumbered (splits become ISC-N.M, drops become tombstones). Status flows one way, ISA → HTML, via `bun ~/.claude/skills/_BLUEPRINT/Tools/IsaSync.ts relay-fork-telegram-plus.html`. Any run that builds this plan adopts this file as its working ISA; never create a parallel one.

## Problem

Jay has three Telegram bridges and each is best at something different. The old bridge (LifeOS 7.1.1 Pulse Telegram module plus Jay's changes) streams replies, uses JVOS STT, speaks with ElevenLabs, sends pictures, runs Opus with LifeOS context and lets background agents report back, but a text can do almost anything and it only exists on LifeOS 7. Relayer (garkpit/Relayer) is fast (warm runs), puts time lines on messages and has a /settings menu, but is read-only and has no voice or streaming. PR 3160 ships with LifeOS 8 and has the real safety model (rings, texting guard, held actions), but the 5 Dec 2026 live test on Mmm showed: one process per text (5–7 s each), texts folded into one reply, no streaming, every spoken reply failing, no pictures in replies, no model or effort passed, no background agents, and a false health alarm.

## Vision

One Telegram line to Mai on each of Jay's Macs (each with its own bot) that is as safe as PR 3160, as pleasant as the old bridge and as quick and phone-controllable as Relayer. Replies stream in; follow-ups take a couple of seconds; voice notes go through JVOS on Yummy; replies can be spoken (ElevenLabs or free Fish) or carry pictures; Opus answers with Jay's context; background agents ask which model to use and report back; risky actions still wait for a ✅.

## Out of Scope

- Upstreaming to danielmiessler/LifeOS (this is Jay's own fork; pieces may be offered later, separately).
- iMessage as a goal (not deliberately broken, but not tested or extended).
- Changing JVOS STT itself, or making JVOS reachable from each Mac (Jay handles that).
- Old-bridge extras not chosen: memory proposals with buttons, BabelFish rewrites, swipe-reply routing, PollWatch watchdog.
- Any paid Fish model.
- A soak period, automated test campaigns and a staged rollout (Jay, 2026-12-05: "none of this really heavy soak tool… let's just get on with it").
- Deploying to Yummy or Tasty before their LifeOS upgrade; upgrading them is Jay's separate job.
- The Relay Swift host app on Mmm (not needed for a Telegram-only bridge; Mmm's SDK can't build it).

## Constraints

- Base is PR 3160 head e849f1c (photomohsen, pr/relay-telegram) on LifeOS v8.761.0; branch `relay-plus` on garkpit/LifeOS.
- The texting guard, rings and held actions must keep working; nothing reachable from the phone may weaken them.
- Settings must live outside bridge-config.json (a texting session can edit that file) in a guard-LOCKED file.
- Speech-to-text is JVOS STT on Yummy (Jay, 2026-12-05: "just assume we're going to be using jvostt"); address set per Mac.
- Fish only on its free model (s2.1-pro-free); drama-3 is paid ($10/M bytes promo, ~$50/M list).
- Installed LifeOS is changed only by a reversible patch with backups and restore.sh, preserving installer placeholder fills.
- Mmm is the development and test Mac. Yummy and Tasty are not touched until after their LifeOS upgrade and Jay's go. Each Mac that runs it has its own bot. The bridge never depends on Pulse.
- Bridge state (USER/RELAY) is per-Mac: excluded from the Syncthing-shared USER folder on every Mac that runs the bridge.
- Steps that change another Mac, disable the old bridge, archive a repo or spend money wait for Jay.

## Goal

`relay-plus` built, running and fully usable on **Mmm** (LifeOS 8.761.0, test bot @Jays_Archon_bot), passing the criteria below, with Yummy and Tasty untouched. Jay plays with it and fixes what he finds. After Yummy and Tasty are upgraded to the latest LifeOS, and only when Jay says go, relay-plus is rebased onto that version and deployed to them; the old Pulse bridge is retired and Relayer archived when Jay says so.

## Criteria

### Phase 0: Fork, baseline and spikes

- [x] ISC-1: Branch relay-plus exists in garkpit/LifeOS, created from PR 3160's head e849f1c, and is cloned to ~/Projects/RelayFork/LifeOS. (probe: git -C ~/Projects/RelayFork/LifeOS merge-base --is-ancestor e849f1c relay-plus exits 0)
- [x] ISC-2: A remote for photomohsen's fork tracks pr/relay-telegram, so a rebase onto a newer PR head is one command. (probe: git -C ~/Projects/RelayFork/LifeOS remote -v lists photomohsen/LifeOS)
- [x] ISC-3: The PR's three test files pass on the untouched branch (68 tests). (probe: bun test on policy.test.ts, telegram.test.ts, texting-guard-telegram.test.ts → 68 pass, 0 fail)
- [x] ISC-4: Spike A: one claude --print --input-format stream-json --output-format stream-json --include-partial-messages --verbose process, with the bridge's GUARD_SETTINGS and empty MCP config, answers three user lines written one after another, giving text deltas and exactly one result per line. (probe: specs/spikes/A-warm-run.md records 3 results and a non-zero delta count)
- [x] ISC-5: Spike B: inside that warm run, a CONFIRM-class tool call in turn 2 is held by the texting guard just as in a fresh run. (probe: texting-auth.json holds a confirmPending after the scripted turn 2)
- [x] ISC-6: Spike C: a turn that launches a background Agent emits task events on stdout and a later result after turn 0 while stdin stays open. (probe: specs/spikes/C-background.md shows a second result line after turn 0)
- [x] ISC-7: Spike D: a PreToolUse hook on Agent that returns permissionDecision: "allow" with updatedInput changes the subagent's model; the note records whether an effort field is honoured too. (probe: the subagent's transcript shows the rewritten model)
- [x] ISC-8: Spike E: a launch mode that skips Jay's desk hooks still runs the texting guard. (probe: no desk banner in output AND a guard deny is logged for a LOCKED path)
- [ ] ISC-9: [DROPPED 2026-12-05 — Jay: "don't worry about the fish api key, just pretend it's there. don't worry about testing it"] Spike F: Fish's s2.1-pro-free model speaks with the DA's reference voice at no cost. (probe: audio over 1 kB returned and Jay confirms the Fish balance did not change)
- [x] ISC-96: /RELAY is in Mmm's Syncthing ignore list for the shared USER folder, so bridge config, thread, approvals and inbox stay on Mmm. (probe: rg -x '/RELAY' ~/.claude/LIFEOS/USER/.stignore matches)
- [x] ISC-10: FakeTelegram and fake-claude are ported under bridge/testing/ and one round-trip test passes offline. (probe: bun test LIFEOS/RELAY/bridge/testing exits 0 with networking blocked)

### Phase 1: Warm conversation engine

- [x] ISC-11: engine.ts runs one long-lived Claude Code process per conversation with the PR's argv plus stream-json input and partial messages, keeping GUARD_SETTINGS, strict empty MCP config and the env scrub. (probe: unit test: argv has --settings GUARD_SETTINGS and --input-format stream-json; child env has no ANTHROPIC_API_KEY)
- [x] ISC-12: Each conversation has a FIFO queue: a text that arrives mid-turn is written only after the current result, so every text gets exactly one reply of its own. (probe: FakeTelegram burst test: 15 numbered texts in 3 s → 15 replies, each with its own number)
- [x] ISC-13: Steering into a running turn is removed, and the prompt lines that told the model to fold texts together are reworded. (probe: rg -n "fold it in|steered_into_task|STEER_NOTE" LIFEOS/RELAY/bridge finds nothing in live code)
- [x] ISC-14: A run closes after keepready minutes idle (default 15); at most 4 runs stay open, and the least recently used idle run is closed first. (probe: fake-clock unit test: closes at 15 min; a 5th run evicts the oldest idle one)
- [x] ISC-15: A closed conversation resumes with --resume <session id>; “no conversation found” retries once fresh. (probe: fake-claude test: lost session → one fresh retry and the reply is delivered)
- [x] ISC-16: While background tasks are live, the run stays open past keepready up to a 60-minute cap, and each later result is sent as a new message. (probe: fake-claude emits a task start and a later result → a second Telegram message; at the cap the run ends with a “background cap” note)
- [x] ISC-17: A settings change closes only that conversation's run; the thread carries on through resume. (probe: unit test: other conversations' runs stay open; next message uses --resume)
- [x] ISC-18: Held actions still work in a warm run: ✅ re-issues exactly the held call once; ❌ declines it. (probe: FakeTelegram + fake-claude confirm test passes for both taps)
- [x] ISC-19: All bridge tests pass. (probe: bun test LIFEOS/RELAY/bridge exits 0)
- [x] ISC-20: A crash mid-turn does not lose queued texts: the next text starts a fresh run and is answered. (probe: fake-claude kill test: the queued text gets a reply)
- [x] ISC-21: Live on Mmm: over 10 follow-up texts in one warm run, the median reply time is at least 30% below the first (cold) reply's time; the numbers are recorded. (probe: bridge.log received→replied timings, summarised in the ISA Verification section)

### Phase 2: Streaming replies

- [x] ISC-22: TelegramClient gains editMessageText and deleteMessage, both with the bridge's send retries and timeouts. (probe: unit tests against FakeTelegram)
- [x] ISC-23: The first text delta sends a message; later deltas edit it no more than once a second with a “ ▌” cursor; a 429 waits its retry_after; a final flush always runs. (probe: fake-clock unit test: ≤1 edit per second, 429 honoured, last edit carries the full text)
- [x] ISC-24: Partial [[IMG:…]], [[VOICE]] and SPOKEN: text is never shown mid-stream. (probe: unit test feeding a tag split across three deltas)
- [x] ISC-25: The final edit uses the PR's formatting, splits replies over 4 000 characters at word boundaries, and puts held-action buttons on the last piece. (probe: unit tests for formatting, a 9 000-character reply and a held action)
- [x] ISC-26: The reply time line is at the top of the streamed message from the first edit. (probe: unit test: first edit text starts with the time line)
- [x] ISC-27: A turn that fails mid-stream ends with a final edit that has no cursor and a short failure note. (probe: FakeTelegram abort test: last edit has no “ ▌”)
- [x] ISC-28: Live on Mmm: the first visible text appears within 3 s (median) of a warm turn starting. (probe: bridge.log stream_first_edit minus received, 10 texts)

### Phase 3: Settings menu, time lines and the model default

- [x] ISC-29: Settings live in USER/RELAY/state/chat-settings.json (mode 0600), not in bridge-config.json, and the texting guard treats the file as LOCKED. (probe: guard test: a Write or Bash edit of chat-settings.json from a texting session is denied)
- [x] ISC-30: Settings and defaults: model (Opus; Opus/Sonnet/Haiku), effort (medium), agent picker (ask), agent default (Opus high), voice (off/on/once), voice engine (ElevenLabs/Fish), desk hooks (on), keep ready (15 min), time lines in and out (on). (probe: unit test of the schema and defaults)
- [x] ISC-31: Settings that widen what a text can do (tools, approvals, allowFrom, ownChannels, countersign, STT address) are never offered or accepted from the phone. (probe: unit test: /set allowFrom … and /set tools … refused)
- [x] ISC-32: Every run passes --model and --effort from the settings (default Opus at medium). (probe: unit test: default argv contains the Opus model id and --effort medium)
- [x] ISC-33: /settings, /settings <name>, /set <name> <choice> and /voice [on|off|once] are answered by the bridge; the assistant never sees them. (probe: FakeTelegram test: the run receives no line for these commands)
- [x] ISC-34: Telegram shows an overview (one button per setting) and a detail view (choices in rows of three, ✓ on the current one, “‹ All settings”), edited in place on each tap; callback data uses a new s: namespace of at most 64 bytes beside confirm:yes|no. (probe: unit tests for mapUpdate, menu rendering and in-place edit)
- [x] ISC-35: Each change is saved, logged as setting_changed with who and what, and used from the next message. (probe: FakeTelegram test: tap → file updated, log line written, next run uses the new value)
- [x] ISC-36: setMyCommands registers /settings and /voice at start. (probe: FakeTelegram records the setMyCommands call)
- [x] ISC-37: Every message to the assistant starts with a line giving when it was sent (Telegram's time, the Mac's zone), the gap since the previous message, the time since the last reply, and any delay of 60 s or more. (probe: Relayer's timestamp tests ported and passing)
- [x] ISC-38: Every reply, including send.ts sends, starts with a short line like [Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]; menus do not. (probe: unit tests on the send path and on send.ts)
- [x] ISC-39: The last-message and last-reply times survive a bridge restart. (probe: test: restart between two messages → the gap is still stated)
- [x] ISC-40: The system prompt tells the assistant what the lines mean and never to write its own. (probe: unit test on the built system prompt)
- [x] ISC-41: All bridge tests pass. (probe: bun test LIFEOS/RELAY/bridge exits 0)
- [x] ISC-42: Live on Mmm: Jay changes model and voice engine from the phone menu and the next reply uses them. (probe: bridge.log shows setting_changed and the next run's argv model)

### Phase 4: Rich LifeOS context

- [x] ISC-43: lifeos-context.ts builds a static block when a run starts: DA identity, principal identity, principal TELOS, the open-sessions part of PROJECTS.md, principal memory and DA memory, capped at 60 000 characters with a truncation marker, added to the system prompt without duplicating what the PR already adds. (probe: unit test: sources listed, cap enforced, no section appears twice)
- [x] ISC-44: Memory relevant to each message (the old bridge's BM25 look-up) is put in the turn block, capped at 6 000 characters. (probe: unit test with a fixture memory folder)
- [x] ISC-45: When any context file changes, the next message starts a fresh run, so a warm run never answers from stale identity. (probe: unit test: touch DA_MEMORY.md → next turn respawns)
- [ ] ISC-46: Live on Mmm: “What are my goals for 2026?” is answered with G0–G3 without a Read of TELOS. (probe: bridge.log for that turn shows no Read tool call)

### Phase 5: Voice in through JVOS STT

- [ ] ISC-47: transcribeAudio posts the note to JVOS's OpenAI-style endpoint (POST <stt.url>/audio/transcriptions, multipart `file` as audio/ogg plus `model`, Bearer token from the owner-only ~/.config/jaysveryownstt/token of 32+ characters) and reads the `text` field; stt.url is set per Mac in bridge-config.json (Mmm: https://yummy.<your-tailnet>.ts.net:47000/v1). (probe: unit test against a stand-in JVOS server checks method, path, fields, type and header)
- [ ] ISC-48: JVOS failures get the old bridge's plain replies: offline, starting up (503), auth failed (401), and could-not-transcribe. (probe: unit tests for each status)
- [ ] ISC-49: Known silence phantoms (“Thank you for watching”, “you”, “.”) are treated as a silent note; if ffmpeg is present, a note with mean volume under −60 dB is answered “that note was silent” without calling JVOS. (probe: unit test with the 5 Dec silent sample (voice-samples/0151-01_failed-silent.ogg))
- [ ] ISC-50: The transcript is echoed as “🎙️ …” before the answer. (probe: FakeTelegram test)
- [ ] ISC-51: A failed Telegram file download logs the real error (name, code, message cut at “bot”) and retries once after 2 s on a network error. (probe: unit test: fetch throws ECONNRESET once → second try succeeds; log line has no token)
- [ ] ISC-52: The 5 Dec TEST DIAGNOSTIC and TEST CHANGE edits are replaced by the permanent code above. (probe: rg -n "TEST DIAGNOSTIC|TEST CHANGE" LIFEOS/RELAY/bridge finds nothing)
- [ ] ISC-97: Yummy's JVOS STT at https://yummy.<your-tailnet>.ts.net:47000/v1 transcribes a voice sample sent from Mmm with Mmm's token, and Mmm's bridge-config stt.url points at it. (probe: from Mmm, curl POST of reference/voice-samples/0152-05_speech.ogg to /v1/audio/transcriptions with the bearer token returns HTTP 200 and non-empty text)
- [ ] ISC-53: Live: five voice notes from the phone are transcribed by JVOS and answered. (probe: bridge.log shows 5 transcriptions with JVOS as the model and 5 replies)

### Phase 6: Voice out — ElevenLabs and Fish

- [ ] ISC-54: tts.ts defines speak(text) → {audio, mime, filename} and picks the provider from the voice-engine setting. (probe: unit test: engine setting selects the provider)
- [ ] ISC-55: The ElevenLabs provider is ported: voice id from LIFEOS_CONFIG da.voices.main, eleven_turbo_v2_5, opus_48000_64 OGG sent as a voice note, pronunciation rules and homographs applied, speed setting honoured. (probe: unit test with a stand-in fetch checks URL, headers and body)
- [ ] ISC-56: The Fish provider calls FishTTS with the model forced to s2.1-pro-free. (probe: unit test: request carries model s2.1-pro-free)
- [ ] ISC-57: If the chosen engine fails, the text reply is unaffected and voice_reply_failed is logged with the reason. (probe: unit test: missing key → text sent, log has a reason)
- [ ] ISC-58: Voice mode off/on/once is set by /voice or the menu, a trailing “+v” arms once, and [[VOICE]] in a reply forces speech. (probe: unit tests for each trigger)
- [ ] ISC-59: The spoken text is the model's own SPOKEN: line (no extra Sonnet call), and replies under 8 words are not spoken unless forced. (probe: unit tests)
- [ ] ISC-60: Live: with voice on, Jay hears an ElevenLabs reply, switches to Fish in the menu and hears a Fish reply. (probe: bridge.log shows two voice sends with different engines; Jay confirms both played)

### Phase 7: Pictures out

- [ ] ISC-61: [[IMG:…]] lines are taken out of the shown text and each picture is sent after the text with sendPhoto. (probe: FakeTelegram test: text without the tag, then one photo)
- [ ] ISC-62: Each picture is checked first: absolute path, a regular file after resolving links, png/jpg/jpeg/webp/gif whose first bytes match, at most 10 MB; otherwise “(couldn't send image: reason)”. (probe: unit tests for each rejection)
- [ ] ISC-63: The system prompt tells the assistant how to send pictures. (probe: unit test on the built system prompt)
- [ ] ISC-64: Live: “send me a picture of a heron” returns a picture on the phone. (probe: bridge.log shows a sendPhoto; Jay confirms it arrived)

### Phase 8: Model and effort picker for background agents

- [ ] ISC-65: A new PreToolUse hook, RelayAgentPicker.hook.ts (matcher Agent), is added to the bridge's GUARD_SETTINGS; with the picker set to ask, it writes a request file to state/agent-pick/ and waits. (probe: hook unit test with a temporary state folder)
- [ ] ISC-66: The bridge sees the request and sends a menu: a model row (Opus/Sonnet/Haiku), an effort row (low to max) and “Use default (Opus high)”, with callback data p:<id>:<choice>. (probe: FakeTelegram test: request file → menu message with those buttons)
- [ ] ISC-67: A tap is written back and the hook returns permissionDecision: "allow" with updatedInput carrying the chosen model (and effort, if Spike D showed it is honoured). (probe: hook unit test: answer file → exact JSON output)
- [ ] ISC-68: With no tap in 120 s the hook uses Opus at high effort and the chat is told. (probe: fake-clock test: timeout → Opus high, notice sent)
- [ ] ISC-69: With the picker set to default, no menu is shown and the default model and effort are applied. (probe: hook unit test)
- [ ] ISC-70: Live: a request that spawns a background agent shows the menu, Jay picks Sonnet, and the agent runs on Sonnet; its result arrives later as a new message. (probe: subagent transcript model = Sonnet; bridge.log shows the later reply)

### Phase 9: Remaining fixes from the 5 December test

- [ ] ISC-71: Messages sent from the Mac with send.ts reach the thread within 15 s: the bridge sweeps the conversation store every 10 s, not only when a message comes in. (probe: test: a send.ts record appears in the thread log within 15 s with no inbound message)
- [ ] ISC-72: The health check finds the bridge by a pid file written at start (checked for liveness and command), so a bridge launched as bun index.ts counts as one. (probe: bare launch → bun LIFEOS/TOOLS/RelayStatus.ts --json reports 1 bridge and no health_failed after 3 minutes)
- [ ] ISC-73: All bridge, guard and rings tests pass. (probe: bun test LIFEOS/RELAY/bridge hooks/lib LIFEOS/RINGS exits 0)

### Phase 10: Pulse status panel

- [ ] ISC-74: RelayStatus.ts --json also reports transport, bot name, queue length, open runs, last received and replied times, model, effort, voice engine and last error. (probe: bun LIFEOS/TOOLS/RelayStatus.ts --json | jq '.queue, .openRuns, .voiceEngine' prints values)
- [ ] ISC-75: A Pulse panel shows that status. (probe: Interceptor screenshot of the Pulse page with the panel)
- [ ] ISC-76: The status JSON matches its schema in a unit test. (probe: bun test LIFEOS/TOOLS status test passes)

### Phase 11: Deploy on Mmm; Yummy and Tasty after their upgrade

- [ ] ISC-77: ops/Deploy.ts applies the diff from v8.761.0 to relay-plus (leaving out USER/): it backs up every installed file it will touch, patches with fuzz so installer fills survive, refuses to finish with any .rej or .orig left, and writes restore.sh; --check is a dry run and --reapply runs after a LifeOS update. (probe: on Mmm: Deploy.ts --check exits 0; apply then restore.sh returns every file to its backup hash)
- [ ] ISC-78: The bridge runs under launchd with a full-path command line (on Mmm a plain plist running bun, no Relay host app) and comes back after launchctl kickstart -k. (probe: launchctl list com.lifeos.relay shows a pid before and after kickstart)
- [ ] ISC-79: [DROPPED 2026-12-05 — Jay: no Mmm stage or automated test runs] Mmm runs relay-plus with @Jays_Archon_bot, and the automated sender's A, B and C runs (31, 15 and 15 texts) get exactly one correct reply per text received. (probe: log analysis script over relay logs: answered once = received, wrong = 0)
- [ ] ISC-80: [DROPPED 2026-12-05 — Jay: no soak period] Seven days on Mmm with no lost or doubled replies and no crash loop. (probe: daily RelayStatus.ts --json checks recorded in the ISA)
- [ ] ISC-81: After Yummy and Tasty are upgraded to the latest LifeOS and Jay says go: relay-plus is rebased onto that LifeOS version; each Mac gets /RELAY in its USER .stignore and its already-synced USER/RELAY copies removed before its bridge first starts; each has its own bot and runs relay-plus through Deploy.ts. (probe: on each Mac, the ARCHITECTURE_SUMMARY version line matches the rebased base, rg -x '/RELAY' ~/.claude/LIFEOS/USER/.stignore matches, and bun LIFEOS/TOOLS/RelayStatus.ts --json reports healthy with its own bot)
- [ ] ISC-82: When Jay says he is happy with it, Yummy's old Pulse Telegram bridge is turned off. (probe: Pulse [telegram] enabled = false on Yummy, and com.lifeos.relay is the only process polling a Telegram bot there)
- [ ] ISC-83: When Jay says so, Relayer and Relayer-private are archived, each README pointing to relay-plus. (probe: gh repo view garkpit/Relayer --json isArchived → true (and for Relayer-private))
- [ ] ISC-84: After a simulated LifeOS update that restores the stock bridge files, Deploy.ts --reapply brings relay-plus back and the tests pass. (probe: restore stock files → reapply → bun test LIFEOS/RELAY/bridge exits 0)

### Validation

- [ ] ISC-85: Every test in the bridge, guard, rings and status suites passes on relay-plus. (probe: bun test LIFEOS/RELAY/bridge hooks/lib LIFEOS/RINGS LIFEOS/TOOLS exits 0)
- [ ] ISC-86: Every changed TypeScript file parses. (probe: git diff --name-only e849f1c relay-plus -- '*.ts' | xargs -n1 bun build --no-bundle >/dev/null exits 0)
- [ ] ISC-87: Anti: no phone setting, menu tap or text can switch off or bypass the texting guard. (probe: test: /set hooks off, then a LOCKED write from the texting session → still denied)
- [ ] ISC-88: Anti: the agent picker never overrides a guard decision; an Agent call with isolation stays denied. (probe: hook test: isolation agent → denied whatever is tapped)
- [ ] ISC-89: Anti: the bridge never asks Fish for a paid model (no drama-3, no s2.1-pro). (probe: rg -n "drama-3|s2\.1-pro\"" LIFEOS/RELAY/bridge finds nothing; unit test asserts the model header)
- [ ] ISC-90: Anti: no log or message ever contains the bot token or a URL with it. (probe: rg -n "bot[0-9]{6,}:" ~/.claude/LIFEOS/USER/RELAY ~/.claude/LIFEOS/MEMORY/STATE finds nothing)
- [ ] ISC-91: Anti: no text is ever folded into another text's reply. (probe: burst test: replies = texts, each quoting only its own number)
- [ ] ISC-92: Anti: the context block and turn block never contain secrets. (probe: unit test: built blocks have no API_KEY=, no token-shaped strings)
- [ ] ISC-93: Anti: a non-image file is never sent as a picture. (probe: unit test: a text file named .png is rejected by its first bytes)
- [ ] ISC-94: Anti: the bridge never depends on Pulse; stopping Pulse leaves texting working. (probe: stop Pulse on Mmm → a text is still answered)
- [ ] ISC-95: Anti: the branch contains no secrets, chat ids or personal values (those stay in USER config). (probe: gitleaks detect on the branch diff is clean, and a search for the tg id and token file paths finds nothing)

## Features

| Feature | Source | Phase | ISCs |
|---|---|---|---|
| Fork, baseline, spikes, offline harness, per-Mac sync | — | 0 | ISC-1–10, ISC-96 |
| Warm conversation engine, queue, background agents | Relayer, old bridge | 1 | ISC-11–21 |
| Streaming replies | old bridge | 2 | ISC-22–28 |
| Settings store and menu, time lines, Opus medium default | Relayer | 3 | ISC-29–42 |
| Rich LifeOS context | old bridge | 4 | ISC-43–46 |
| Voice in through JVOS (Yummy's, over Tailscale), download robustness | old bridge, 5 Dec test | 5 | ISC-47–53, ISC-97 |
| Voice out: ElevenLabs and Fish (free) | old bridge, PR 3160 | 6 | ISC-54–60 |
| Pictures out | old bridge | 7 | ISC-61–64 |
| Background-agent model/effort picker | new | 8 | ISC-65–70 |
| Mac sends in thread, health check | 5 Dec test | 9 | ISC-71–73 |
| Pulse status panel | new | 10 | ISC-74–76 |
| Deploy on Mmm; Yummy and Tasty after their upgrade; retirement when Jay says so | — | 11 | ISC-77–84 (79, 80 dropped) |
| Global validation and anti-criteria | — | — | ISC-85–95 |

## Test Strategy

| ISC | Phase | Probe |
|---|---|---|
| ISC-1 | P0 | git -C ~/Projects/RelayFork/LifeOS merge-base --is-ancestor e849f1c relay-plus exits 0 |
| ISC-2 | P0 | git -C ~/Projects/RelayFork/LifeOS remote -v lists photomohsen/LifeOS |
| ISC-3 | P0 | bun test on policy.test.ts, telegram.test.ts, texting-guard-telegram.test.ts → 68 pass, 0 fail |
| ISC-4 | P0 | specs/spikes/A-warm-run.md records 3 results and a non-zero delta count |
| ISC-5 | P0 | texting-auth.json holds a confirmPending after the scripted turn 2 |
| ISC-6 | P0 | specs/spikes/C-background.md shows a second result line after turn 0 |
| ISC-7 | P0 | the subagent's transcript shows the rewritten model |
| ISC-8 | P0 | no desk banner in output AND a guard deny is logged for a LOCKED path |
| ISC-9 | P0 | audio over 1 kB returned and Jay confirms the Fish balance did not change |
| ISC-96 | P0 | rg -x '/RELAY' ~/.claude/LIFEOS/USER/.stignore matches |
| ISC-10 | P0 | bun test LIFEOS/RELAY/bridge/testing exits 0 with networking blocked |
| ISC-11 | P1 | unit test: argv has --settings GUARD_SETTINGS and --input-format stream-json; child env has no ANTHROPIC_API_KEY |
| ISC-12 | P1 | FakeTelegram burst test: 15 numbered texts in 3 s → 15 replies, each with its own number |
| ISC-13 | P1 | rg -n "fold it in\|steered_into_task\|STEER_NOTE" LIFEOS/RELAY/bridge finds nothing in live code |
| ISC-14 | P1 | fake-clock unit test: closes at 15 min; a 5th run evicts the oldest idle one |
| ISC-15 | P1 | fake-claude test: lost session → one fresh retry and the reply is delivered |
| ISC-16 | P1 | fake-claude emits a task start and a later result → a second Telegram message; at the cap the run ends with a “background cap” note |
| ISC-17 | P1 | unit test: other conversations' runs stay open; next message uses --resume |
| ISC-18 | P1 | FakeTelegram + fake-claude confirm test passes for both taps |
| ISC-19 | P1 | bun test LIFEOS/RELAY/bridge exits 0 |
| ISC-20 | P1 | fake-claude kill test: the queued text gets a reply |
| ISC-21 | P1 | bridge.log received→replied timings, summarised in the ISA Verification section |
| ISC-22 | P2 | unit tests against FakeTelegram |
| ISC-23 | P2 | fake-clock unit test: ≤1 edit per second, 429 honoured, last edit carries the full text |
| ISC-24 | P2 | unit test feeding a tag split across three deltas |
| ISC-25 | P2 | unit tests for formatting, a 9 000-character reply and a held action |
| ISC-26 | P2 | unit test: first edit text starts with the time line |
| ISC-27 | P2 | FakeTelegram abort test: last edit has no “ ▌” |
| ISC-28 | P2 | bridge.log stream_first_edit minus received, 10 texts |
| ISC-29 | P3 | guard test: a Write or Bash edit of chat-settings.json from a texting session is denied |
| ISC-30 | P3 | unit test of the schema and defaults |
| ISC-31 | P3 | unit test: /set allowFrom … and /set tools … refused |
| ISC-32 | P3 | unit test: default argv contains the Opus model id and --effort medium |
| ISC-33 | P3 | FakeTelegram test: the run receives no line for these commands |
| ISC-34 | P3 | unit tests for mapUpdate, menu rendering and in-place edit |
| ISC-35 | P3 | FakeTelegram test: tap → file updated, log line written, next run uses the new value |
| ISC-36 | P3 | FakeTelegram records the setMyCommands call |
| ISC-37 | P3 | Relayer's timestamp tests ported and passing |
| ISC-38 | P3 | unit tests on the send path and on send.ts |
| ISC-39 | P3 | test: restart between two messages → the gap is still stated |
| ISC-40 | P3 | unit test on the built system prompt |
| ISC-41 | P3 | bun test LIFEOS/RELAY/bridge exits 0 |
| ISC-42 | P3 | bridge.log shows setting_changed and the next run's argv model |
| ISC-43 | P4 | unit test: sources listed, cap enforced, no section appears twice |
| ISC-44 | P4 | unit test with a fixture memory folder |
| ISC-45 | P4 | unit test: touch DA_MEMORY.md → next turn respawns |
| ISC-46 | P4 | bridge.log for that turn shows no Read tool call |
| ISC-47 | P5 | unit test against a stand-in JVOS server checks method, path, fields, type and header |
| ISC-48 | P5 | unit tests for each status |
| ISC-49 | P5 | unit test with the 5 Dec silent sample (voice-samples/0151-01_failed-silent.ogg) |
| ISC-50 | P5 | FakeTelegram test |
| ISC-51 | P5 | unit test: fetch throws ECONNRESET once → second try succeeds; log line has no token |
| ISC-52 | P5 | rg -n "TEST DIAGNOSTIC\|TEST CHANGE" LIFEOS/RELAY/bridge finds nothing |
| ISC-97 | P5 | from Mmm: curl POST of a voice sample to /v1/audio/transcriptions with the token → HTTP 200 and non-empty text |
| ISC-53 | P5 | bridge.log shows 5 transcriptions with JVOS as the model and 5 replies |
| ISC-54 | P6 | unit test: engine setting selects the provider |
| ISC-55 | P6 | unit test with a stand-in fetch checks URL, headers and body |
| ISC-56 | P6 | unit test: request carries model s2.1-pro-free |
| ISC-57 | P6 | unit test: missing key → text sent, log has a reason |
| ISC-58 | P6 | unit tests for each trigger |
| ISC-59 | P6 | unit tests |
| ISC-60 | P6 | bridge.log shows two voice sends with different engines; Jay confirms both played |
| ISC-61 | P7 | FakeTelegram test: text without the tag, then one photo |
| ISC-62 | P7 | unit tests for each rejection |
| ISC-63 | P7 | unit test on the built system prompt |
| ISC-64 | P7 | bridge.log shows a sendPhoto; Jay confirms it arrived |
| ISC-65 | P8 | hook unit test with a temporary state folder |
| ISC-66 | P8 | FakeTelegram test: request file → menu message with those buttons |
| ISC-67 | P8 | hook unit test: answer file → exact JSON output |
| ISC-68 | P8 | fake-clock test: timeout → Opus high, notice sent |
| ISC-69 | P8 | hook unit test |
| ISC-70 | P8 | subagent transcript model = Sonnet; bridge.log shows the later reply |
| ISC-71 | P9 | test: a send.ts record appears in the thread log within 15 s with no inbound message |
| ISC-72 | P9 | bare launch → bun LIFEOS/TOOLS/RelayStatus.ts --json reports 1 bridge and no health_failed after 3 minutes |
| ISC-73 | P9 | bun test LIFEOS/RELAY/bridge hooks/lib LIFEOS/RINGS exits 0 |
| ISC-74 | P10 | bun LIFEOS/TOOLS/RelayStatus.ts --json \| jq '.queue, .openRuns, .voiceEngine' prints values |
| ISC-75 | P10 | Interceptor screenshot of the Pulse page with the panel |
| ISC-76 | P10 | bun test LIFEOS/TOOLS status test passes |
| ISC-77 | P11 | on Mmm: Deploy.ts --check exits 0; apply then restore.sh returns every file to its backup hash |
| ISC-78 | P11 | launchctl list com.lifeos.relay shows a pid before and after kickstart |
| ISC-79 | P11 | dropped |
| ISC-80 | P11 | dropped |
| ISC-81 | P11 | per Mac after upgrade: version matches rebased base; /RELAY in .stignore; RelayStatus.ts --json healthy with own bot |
| ISC-82 | P11 | Pulse [telegram] enabled = false on Yummy; only com.lifeos.relay polls a bot |
| ISC-83 | P11 | gh repo view garkpit/Relayer --json isArchived → true (and for Relayer-private) |
| ISC-84 | P11 | restore stock files → reapply → bun test LIFEOS/RELAY/bridge exits 0 |
| ISC-85 | Validation | bun test LIFEOS/RELAY/bridge hooks/lib LIFEOS/RINGS LIFEOS/TOOLS exits 0 |
| ISC-86 | Validation | git diff --name-only e849f1c relay-plus -- '*.ts' \| xargs -n1 bun build --no-bundle >/dev/null exits 0 |
| ISC-87 | Validation | test: /set hooks off, then a LOCKED write from the texting session → still denied |
| ISC-88 | Validation | hook test: isolation agent → denied whatever is tapped |
| ISC-89 | Validation | rg -n "drama-3\|s2\.1-pro\"" LIFEOS/RELAY/bridge finds nothing; unit test asserts the model header |
| ISC-90 | Validation | rg -n "bot[0-9]{6,}:" ~/.claude/LIFEOS/USER/RELAY ~/.claude/LIFEOS/MEMORY/STATE finds nothing |
| ISC-91 | Validation | burst test: replies = texts, each quoting only its own number |
| ISC-92 | Validation | unit test: built blocks have no API_KEY=, no token-shaped strings |
| ISC-93 | Validation | unit test: a text file named .png is rejected by its first bytes |
| ISC-94 | Validation | stop Pulse on Mmm → a text is still answered |
| ISC-95 | Validation | gitleaks detect on the branch diff is clean, and a search for the tg id and token file paths finds nothing |

## Decisions

- 2026-12-05 (Phase 4): the static block adds only what a run does not already get. A probe on Mmm (claude -p in ~/.claude, no tools) showed that with desk settings on the run already holds the DA and principal identities, the TELOS summary, the project routing (CLAUDE.md @-imports) and both memory files; with `--setting-sources ""` it holds none of them. The PR also puts both memory files in the system prompt itself (LoadMemory forText). So: desk on adds only the open-sessions part of PROJECTS.md (absent on Mmm, so nothing); desk off adds identities, TELOS and open sessions, plus per-message BM25 memory, which MemoryTurnStart supplies when desk is on. Memory files are never added twice. The run fingerprint now includes a content hash of every context file, CLAUDE.md and its imports, since a warm run reads them only when it starts.

- 2026-12-05: Jay: "relay" means the old bridge (Pulse Telegram module, LifeOS 7.1.1 + Jay's JVOS STT, voice tags, images); newest copy on Yummy, similar on Tasty; Mmm holds a legacy copy. "Relayer" is garkpit/Relayer.
- 2026-12-05: Jay: target is **his own fork**, a branch on PR 3160 (`relay-plus` on garkpit/LifeOS).
- 2026-12-05: Jay: from the old bridge — streaming replies, JVOS STT voice in, [[IMG]] pictures out, rich LifeOS context, Opus, background agents.
- 2026-12-05: Jay: voice out — both ElevenLabs and Fish with an easy switch; Fish is out if it needs money. → ElevenLabs default, switch in /settings, Fish only on s2.1-pro-free.
- 2026-12-05: Jay: from Relayer — time lines in/out, /settings menu, warm runs.
- 2026-12-05: Jay: full desk power with PR 3160's guard and held-action buttons kept.
- 2026-12-05: Jay: default model Opus at medium effort, changeable in settings; when a background task is spun off, the bridge asks for model and effort with a mini-menu; no answer → Opus at high effort.
- 2026-12-05: Jay: every Mac runs it with its own bot. Clarified: this does not require Pulse.
- 2026-12-05: Jay: fix all four test findings (folded replies, voice robustness, Mac sends in thread, health false alarm); keep JVOS as is, add a silent-note pre-check only if easy.
- 2026-12-05: Jay: retire the old bridge and archive Relayer after a 7-day soak; add an optional Pulse status panel; iMessage not a goal.
- 2026-12-05: Jay: output as a Blueprint in ~/Projects/RelayFork/specs.
- 2026-12-05: Jay: JVOS STT on Yummy will be used by every Mac; reachability is Jay's to sort later ("don't worry about it"). No mlx_whisper fallback is planned.
- 2026-12-05: [auto] One long-lived Claude Code process per conversation (stream-json in, partial messages out) is the core change, because it delivers warm runs, streaming and background agents together and gives each text its own reply through a strict queue (blast: high; proved first by Spikes A–C).
- 2026-12-05: [auto] Keep the Claude Code CLI rather than the Agent SDK, because the PR's guard wiring (`--settings GUARD_SETTINGS`, strict MCP) is CLI argv and Relayer proved warm stream-json runs with the CLI (blast: medium).
- 2026-12-05: [auto] Plan images left as placeholders: the OpenAI key in ~/.claude/.env returned 401 "account deactivated" (blast: low; fill later via the Image Generation workflow).
- 2026-12-05: Jay answered the open questions: (1) the public fork is fine, carry on; (2) agreed that a Mac must be on LifeOS 8 to run relay-plus; (3) agreed: the spoken text is the model's own SPOKEN: line, no Sonnet summary; (4) Mmm's Relay host app is paused, a later phase: "let's just get it up and running".
- 2026-12-05: Jay: no Mmm stage, no soak period, no automated test campaigns: build and run it on Yummy, "I'll play with it on Yummy… if it's got bugs, I'll just find them and fix them." Tasty can follow (Jay: if it replicates automatically, fine). → ISC-79 and ISC-80 dropped; ISC-81 to ISC-83 rescoped to Yummy and to Jay's say-so.
- 2026-12-05: Jay: the work moves to a session on Yummy; Rex could not link this session to Yummy, so Jay copies ~/Projects/RelayFork across by hand.
- 2026-12-05: [auto] Open decision 5 (desk hooks on by default, switch in /settings) and 6 (no automatic Fish→ElevenLabs fallback) keep their recommendations, since Jay raised no objection (blast: low, both switchable).
- 2026-12-05: Jay: develop on **Mmm** instead, so there is a fully working version to play and test with that does not affect Yummy or Tasty until he decides, which will be after they are upgraded to the latest LifeOS. → Live checks on Mmm with @Jays_Archon_bot; Yummy and Tasty get relay-plus only after their upgrade and his go (ISC-81 rescoped).
- 2026-12-05: Jay approved adding `/RELAY` to the shared USER folder's .stignore on Mmm (done; ISC-96). Yummy and Tasty need the same line, and their already-synced USER/RELAY copies removed, before their bridges first start (ISC-81).
- 2026-12-05: Jay: during development Mmm reaches **Yummy's JVOS over Tailscale**. Checked at 07:00 UTC: Yummy is on the tailnet but port 47000 times out from Mmm, so JVOS needs to listen on the tailnet address (Jay's task; ISC-97). Until then a voice note gets the plain "voice transcription is offline" reply and text is unaffected.
- 2026-12-05: Jay: JVOS is now reachable tailnet-wide at `https://yummy.<your-tailnet>.ts.net:47000/v1`, the same OpenAI-style transcription endpoint Hermes uses, taking the bearer token from `~/.config/jaysveryownstt/token` (valid from every tailnet device). → ISC-47 now targets `POST /v1/audio/transcriptions` (multipart `file` + `model`, read `text`), not the old bridge's `/v1/transcribe` with field `audio`. The `model` value to send is whatever Hermes sends (to confirm from Hermes's config).
- 2026-12-05: [auto] From Spike C: the CLI runs turns of its own when a background task finishes, so the engine adds `--replay-user-messages` and attributes each `result` to the latest replayed user line that has none yet; a `result` with no line pending is a background report sent as a new message. Live tasks are tracked by `task_id` from `task_started`/`task_updated`, nested `owned_by_subagent` tasks included (blast: high; this is ISC-12/16's core).
- 2026-12-05: [auto] From Spike D: the agent picker sends the chat a short notice of the model and effort applied on every pick, not only on timeout, because the parent model otherwise reports the model it asked for (blast: low).
- 2026-12-05: [auto] From Spike E: "desk hooks off" uses `--setting-sources ""` and copies Jay's `permissions.deny`/`ask` into the bridge's `--settings`, so turning hooks off never loosens a deny rule (blast: medium).
- 2026-12-05: [auto] Spike F (Fish free model) waits on Jay: Mmm has no Fish API key, and the probe needs his balance check. It does not block Phases 1–5 (blast: low).
- 2026-12-05: Jay waived Spike F: the Fish provider is built as if the key is present, with no live test (ISC-9 dropped). ISC-56 and ISC-89 still hold the bridge to the free model in code.
- 2026-12-05: [auto] Relay+ keeps a conversation's session across texts: a warm run continues it, and a closed run resumes the saved session (ISC-15). This replaces the PR's "fresh session per text, the thread view is the memory" (Tex F18), which made sense only while every text paid a cold start. The view is still sent on a fresh session's first turn. Known gap: a resumed session doesn't see what send.ts sent from the Mac since; Phase 9's thread sweep is the place to fix it (blast: medium).
- 2026-12-05: [auto] Warm runs are on only inside the bridge (`enableWarmRuns()` in index.ts). Probe.ts, the evals and the health check stay one-shot, so a script never holds a child process for the keep-ready window (blast: low).
- 2026-12-05: [auto] The handler's existing per-conversation queue (`active` chain) is the strict FIFO of ISC-12. The engine adds no queue of its own; it matches each result to the replayed text, as Spike C2 showed is safe (blast: medium).
- 2026-12-05: Jay said "go, install it on Mmm". relay-plus 63d0a9c is installed on Mmm's LifeOS 8.761.0 by `~/relayplus-install/install.sh`. That script backs up every file it touches, patches the 14 existing files (placeholders filled with Mai/Jay), and adds the 16 new ones including LIFEOS/RINGS. It restores the PR trial's Telegram bridge-config.json and sets the old per-text sessions.json aside. `~/relayplus-install/restore.sh` undoes all of it. This stands in for Phase 11's Deploy.ts until that exists. In place: 84/84 tests pass, and all 14 patched files match the branch byte for byte.
- 2026-12-05: [auto] Mmm runs the bridge under a plain launchd plist (bun with full paths, no Relay host app); the host app only carries macOS privacy grants a Telegram-only bridge doesn't need (blast: low).

## Changelog

- 2026-12-05: ISA created with the plan; 95 ISCs minted (9 Anti).
- 2026-12-05 (amendment 1): **Conjecture:** the safe path was Mmm first, an automated test campaign, a 7-day soak per Mac, then Yummy and Tasty. **Refutation:** Jay will use it daily on Yummy and fix bugs as he finds them; the staging costs more than it protects. **Learning:** for Jay's own tools, ship to the Mac he uses and keep the safety in the code (guard, anti-criteria, reversible deploy), not in rollout ceremony. ISC-79, ISC-80 dropped; ISC-21/28/42/46/77/94 retargeted from Mmm to Yummy; ISC-81–83 rescoped.
- 2026-12-05 (amendment 2): **Conjecture:** build and run on Yummy, the Mac Jay uses. **Refutation:** Yummy and Tasty are not yet on LifeOS 8 and should stay untouched until Jay upgrades them; Mmm already runs LifeOS 8 with PR 3160 tested. Also found: Syncthing shares USER/RELAY between Macs, so bridge state from Mmm had been copying to Yummy and Tasty. **Learning:** develop on the Mac that already has the target platform, and keep per-Mac runtime state out of shared folders. ISC-21/28/42/46/77/94 back on Mmm; ISC-78 clarified (no host app); ISC-81 rescoped to post-upgrade; ISC-96 (per-Mac sync, done) and ISC-97 (JVOS over Tailscale) added.

## Verification

- 2026-12-05: Phase 4 live on Mmm (f061661). 120 bridge tests pass (10 new in lifeos-context.test.ts: sources, order, no duplicates, cap and marker, desk on and off, turn memory cap, stamp covers CLAUDE.md imports, rewrite-unchanged is no change, a changed DA_MEMORY.md or import changes the fingerprint), plus 28 guard and rings tests. One-off check against Mmm's live files: real BM25 turn memory 3 046 chars in 6 ms; static block 0 chars with desk on, 11 316 chars with desk off (About you / About Jay / TELOS); 10 files stamped. ISC-46 still needs Jay's text.
- 2026-12-05 20:16: ISC-46 live attempt NOT met. Sonnet/high named all four goals correctly (first words and finish both at 8.1–8.2 s, after the tools) but made 2 tool calls: Grep for G-ids over TELOS/{TELOS,GOALS}.md and Read TELOS.md lines 50-99. The transcript shows PRINCIPAL_TELOS.md was loaded (CLAUDE.md instructions attachment), so the goals were in context; the model read the source because the summary cuts each goal with '...'. Context present, probe still red.
- 2026-12-06: Published. Jay said "publish relayer"; the Yummy session published lifeos8/ (patches 0001-0005 against 94bd8f2, install.ts, README, stock RINGS, LICENSE-LifeOS) in public github.com/garkpit/Relayer at 2082371, built from relay-plus 5322d87. Roles agreed: Mmm owns the source and tests (relay-plus branch); Yummy owns garkpit/Relayer and publishes only on Jay's word. A new version goes to ~/relay-handoff on Mmm as lifeos8.tgz plus a bundle, and Jay is told.

- 2026-12-05 19:00 UTC: ISC-42 met on Mmm. Jay set effort medium→high (18:57:59), model opus→sonnet (18:59:32) and voice off→once (18:59:44) from the phone menu; each logged setting_changed with his tg: id. His next text (19:00:09) restarted the run because its fingerprint changed (resumed the same session), and the live run argv was `--model sonnet --effort high`. The reply started streaming in 3.2 s and finished in 3.8 s, and a voice note followed on ElevenLabs (voice_reply_sent); the bridge then set voice once→off itself. The voice engine was not switched (no voiceengine change logged): the ElevenLabs path is proven live, the Fish path is untested on Mmm (no FISH_API_KEY, Spike F dropped on Jay's word).

- 2026-12-05: Phase 3 built and live on Mmm (adfeba9, tests 3dcc9bf). 110 bridge tests pass, plus 28 guard and rings tests, in the branch and in the installed tree. ISC-26 (lazy header test: the line is worked out once at the first send), ISC-29 (texting-guard-relayplus.test.ts: Write, Edit and Bash on chat-settings.json denied as SENSITIVE), ISC-30–36 (settings.test.ts, including a FakeTelegram run where 5 settings commands never reach a warm stand-in run and a tap edits the menu in place, saves the file and logs setting_changed), ISC-37–39 (timestamp.test.ts: Relayer's 8 time-line tests ported, plus TimeLog restart, lines-off and delay cases; send.ts stamp in telegram.test.ts), ISC-40 (soul.test.ts), ISC-41 (110/110). Startup log on Mmm shows telegram_commands_set count 2. Deploy note: update.sh only copied files already on its lists, so voice.ts (first patched in Phase 3) was missed on the first run; fixed by hand with the stock copy backed up for restore.sh, and update.sh now backs up and lists any stock file the branch changes for the first time.

- 2026-12-05 07:40 UTC: Phase 1 — commit 63d0a9c on relay-plus (pushed). `bun test LIFEOS/RELAY/bridge` → 58 pass, 0 fail; engine.test.ts 13/13 on three runs in a row; guard + rings tests 26/26. No tsc errors in engine.ts, run-spec.ts, session.ts, handler.ts or index.ts (the repo carries ~1 500 elsewhere).
  - **ISC-11:** runArgs/runEnv test (guard settings, stream-json in and out, partials, replays, strict empty MCP, tool list; API key, auth token, base URL and CLAUDECODE removed).
  - **ISC-12/91:** 15 numbered texts through FakeTelegram in under 3 s → 15 replies, each carrying only its own number, each quoting its own text, from one warm process.
  - **ISC-13:** `rg "fold it in|steered_into_task|STEER_NOTE" LIFEOS/RELAY/bridge` finds nothing.
  - **ISC-14:** fake clock: open at keep-ready minus 1 s, closed at plus 1 s; the 5th run evicts the least recently used idle run.
  - **ISC-15:** `--resume gone-session` → exit with "No conversation found" (isLostSession); a fresh run then answers. askDA's retry wiring is reviewed, not unit-tested.
  - **ISC-16:** a background report goes out as its own message; live tasks hold the run past keep-ready; a text written during the CLI's own background turn gets its own result; the cap closes the run with a note.
  - **ISC-17:** closeWhere closes one key and leaves the others open.
  - **ISC-20:** a crash mid-turn → exit; the next text runs in a new process (resumed) and is answered.
- ISC-18 (2026-12-05, b3ce4b4): **met.** testing/confirm-round.ts (run in its own process by confirm.test.ts) drives FakeTelegram, TelegramClient, the bridge's admit(), heldActionLine and tapbackIntent, and a warm fake-claude run whose Bash calls go through the real TextingGuard hook, all in a scratch root. ✅: a held `git push` gets the ✅/❌ buttons; the tap re-issues it byte for byte in the same process, the guard allows it once (one approval_consumed), and the same call again is held. ❌: confirm_declined, no grant left, and a forced "Approved." re-issue is still held; nothing ran. Two findings: the guard lets deletes under the system temp roots through by design (P8 scratch), so a held class is needed in tests; and bun test shares loaded modules across files, so a scratch-root test of session.ts must run in its own process (it refuses to start otherwise).
- Phase 2 (2026-12-05, 739e109, deployed to Mmm 17:34): stream.ts renders askDA's new onPreview (the text of the assistant message being written, reset at each message_start) into one Telegram message; handler.ts writes the finished reply over it (sendReply) and falls back to a fresh send if the final edit cannot land; withOutboundRedaction covers every preview, final and note. stream.test.ts, 14 tests:
  - **ISC-22:** editText and deleteMessage through call(); "message is not modified" is not an error; a 429 surfaces.
  - **ISC-23:** fake clock: first text sent at 0 ms, edits at least 1 s apart, 2–3 edits over 3 s, cursor on every edit, final always runs and nothing is sent after it; a 429 (retry after 3) holds edits until 4 000 ms.
  - **ISC-24:** [[IMG:…]], [[VOICE]], SPOKEN: and the yes/no marker split across three deltas never appear in a preview.
  - **ISC-25:** FakeTelegram: a 9 000+ character reply ends as one edit plus two sends, split at words, bold markers turned into entities, buttons on the last piece only; a short held-action reply gets its buttons on the edited message.
  - **ISC-27:** a failed turn ends with the shown text, no cursor, and the note; "stop" ends with "⏹ Stopped."; any other exit ends with "⚠️ That reply was cut short."
  - **ISC-26 stays open:** the renderer puts a header line on the first send, every edit and the final (tested), but the reply time line itself arrives in Phase 3.
  - **ISC-28** needs 10 live texts on Mmm (stream_first_edit minus inbound in bridge.log).
- ISC-28 (Mmm, 2026-12-05 18:04–18:05 UTC, 739e109): **met.** 13 texts reached the bridge in 50 s (10 arrived while a turn was busy and queued), one cold turn then 12 warm, all replied in order, no rate limits, retries or failed edits.
  - **Warm turn start → first visible text:** 2.28, 1.72, 1.85, 3.19, 1.40, 1.83, 1.97, 2.01, 1.60, 7.55 (1 tool), 1.96 and 9.58 (2 tools) s: median 1.97 s against the 3 s bar. Cold first: 6.14 s.
  - **Finding:** a short reply streams for only 0.4–0.7 s before its result, and a tool turn writes no text until after its tools, so the first edit lands just before the final. Streaming pays off on long replies; the felt wait is the model's thinking time before its first word.
  - **Jay's look on the phone (18:10):** replies filled in cleanly, the cursor went at the end, no stray markup.
- ISC-21, run 1 (Mmm, 2026-12-05 08:15–08:18 UTC, relay-plus 63d0a9c). **Not met; the run is confounded.** 11 texts were sent in 56 s, so most queued behind a busy turn. All 11 got a turn, in order.
  - **Turn times (turn_result ms):** cold first 5 963 (0 tools). The 9 warm turns were 8 484, 21 835, 12 417, 8 658, 3 924, 16 209, 6 185, 7 596 and 4 483: median 8 484. The 5 warm turns with no tool calls had a median of 6 185.
  - **Spread:** turn time is set by the work each text asked for (0–5 tool calls, Opus writing 90–400 characters), not by start-up. Start-up is the ~1.8 s that Spike A saves.
  - **Two defects found and fixed:**
    - Text 5 respawned cold (41 763 ms), because the fingerprint hashed the rebuilt one-pager and memory. Fixed in 03b0580.
    - Two replies were lost when sendMessage hung for 30 s with no retry. Fixed in 5192d1c with a transport retry.
  - Both fixes were deployed to Mmm at 08:23 by `~/relayplus-install/update.sh`. A fair rerun needs one identical short text sent 11 times, waiting for each reply.
- ISC-21, run 2 (Mmm, 2026-12-05 11:12–11:15 UTC, relay-plus 5192d1c). **Met.** One warm run (opened once, no respawn) took a cold first text and 11 follow-ups: 9 pings sent one at a time plus 2 questions Jay added.
  - **Received→replied:** cold first (a resume of the saved session) 5.97 s. Follow-ups 4.25, 2.51, 2.47, 3.02, 2.65, 2.45, 20.17 (question, 3 tools), 2.65, 3.76, 18.96 and 12.54 (question, 1 tool) s: median 3.02 s, 49% below cold. The 9 pings alone: median 2.65 s, 56% below.
  - **Two stalls, both Mmm's link to api.telegram.org:** a ping sent about 11:13:05 sat in a dead long poll until it reset at 11:13:31; and at 11:14:39 the awaited "typing…" call hung its full 15 s before the turn could start (the 18.96 s reply). Each time a fresh connection answered in about a second.
  - **Fixed in 3aace69, deployed 11:17:** every Bot API call opens a fresh connection (a new TLS connect costs about 50 ms on Mmm), and "typing…" gets 5 s, no retry, and is never awaited.

- 2026-12-05 06:42 UTC: ISC-4–8: spikes A–E pass on Mmm (Claude Code 2.1.337, haiku; harness ~/Projects/RelayFork/spikes/warm.ts; notes in specs/spikes/).
  - **A:** 3 results for 3 lines, cold 3.0 s, then warm 1.3 s and 1.2 s.
  - **B:** CONFIRM hold in warm turn 2 with `confirmPending` recorded; ✅ between turns re-ran the call once (`approved:delete`). Claude Code itself refuses `rm -rf` in print mode, which is noted.
  - **C:** task_* events, plus results #2 and #3 at 10.2 s and 35.1 s after turn 0, while stdin stayed open.
  - **D:** the subagent ran on claude-sonnet-5-5 with effort low over the parent's haiku.
  - **E:** 0 desk hooks against 9, and the guard still denied a SENSITIVE write.
- ISC-9 (Spike F) is not run: there is no Fish key on Mmm.
- 2026-12-05 07:00 UTC: ISC-10: commit 631fe55 on relay-plus (pushed) adds bridge/testing/{FakeTelegram.ts, fake-claude.ts, harness.test.ts}.
  - `sandbox-exec` (outbound network denied except localhost; `curl https://example.com` → 000 under it) `bun test LIFEOS/RELAY/bridge/testing` → 3 pass, 0 fail.
  - `bun test LIFEOS/RELAY/bridge` → 45 pass, 0 fail.

- 2026-12-05 06:45 UTC: ISC-1/2/3 — branch `relay-plus` created at e849f1c and pushed to garkpit/LifeOS (`git ls-remote origin relay-plus` → e849f1c); cloned to ~/Projects/RelayFork/LifeOS (blob:none) with remotes `upstream` (danielmiessler) and `photomohsen` (pr/relay-telegram, still at e849f1c). PR tests: 68 pass, 0 fail, after `bun install` in LifeOS/install and LIFEOS/RELAY/bridge (a fresh checkout fails with "Cannot find package 'yaml'" until then). Before this, Mmm was restored to stock 8.761.0: restore.sh ran clean; relay state and RINGS saved to ~/pr3160-backup/saved-2026-12-05/ (0700); ELEVENLABS_API_KEY confirmed in ~/.claude/.env by fingerprint only (Secrets.ts doctor).

- 2026-12-05 07:00 UTC: ISC-96 — `/RELAY` appended to `~/.claude/LIFEOS/USER/.stignore` on Mmm (backup of the previous file kept in the session scratchpad); `rg -x '/RELAY'` matches.
- 2026-12-05 07:00 UTC: ISC-97 not yet — `curl http://yummy:47000/` and `http://<yummy-tailnet-ip>:47000/` from Mmm time out (Yummy itself is active on Tailscale).
- 2026-12-05 (after Jay opened JVOS to the tailnet): ISC-97 still not met from Mmm — `tailscale ping yummy` answers in 5 ms, but TCP to <yummy-tailnet-ip>:47000 (and :443) times out, so `https://yummy.<your-tailnet>.ts.net:47000/v1/models` and `/v1/audio/transcriptions` return 000 from Mmm. Mmm's token file exists (0600, 64 bytes) but couldn't be tested. Suspects: Yummy's macOS firewall, a Tailscale ACL that doesn't include Mmm, or the listener bound only to some interfaces.
- 2026-12-05: Baseline before this plan (5 Dec live test on Mmm, PR 3160 as-is): 68/68 PR tests pass; text replies 5–7 s; A run 24/24 correct, B 8/8, C 15/15 correct but 3 folded into other replies; voice transcription works with mlx_whisper; spoken replies fail (no Fish key).
