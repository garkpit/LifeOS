---
project: relay-plus-threads
title: "Relay+ Telegram threads — each topic its own conversation"
isa_format: blueprint-pair-v1
phase: planned
progress: 0/64 (64 minted, 0 dropped)
updated: 2026-12-13T07:10:00Z
plan: relay-plus-threads.html
handover: relay-plus-threads.handover.md
---

# ISA: Relay+ Telegram threads

> **Pairing contract.** This ISA is the system of record for state, criteria (ISCs), probes, decisions, changelog and verification for the plan `relay-plus-threads.html`. The HTML owns narrative, images and presentation. IDs are minted here only, never renumbered (splits become ISC-N.M, drops become tombstones). Status flows one way, ISA → HTML, via `bun ~/.claude/skills/_BLUEPRINT/Tools/IsaSync.ts relay-plus-threads.html`. Any run that builds this plan adopts this file as its working ISA; never create a parallel one.

**Probe conventions.** Commands run from `~/Projects/RelayFork/LifeOS` on branch `relay-plus-threads`. `B` = `LifeOS/install/LIFEOS/RELAY/bridge`. "test X -t Y" means `bun test B/X -t "Y"` passes with 0 fail. "Mmm log" means the bridge log on Mmm (`~/.claude/LIFEOS/USER/RELAY/state/` log files).

## Problem

Relay+ keys everything by person: `threadIdFor` in `B/telegram.ts` gives every direct message the thread id `telegram;-;<sender>`, so one person has one conversation, one Claude session and one memory. Telegram's threaded mode for bots sends a `message_thread_id` with each message in a topic, which the bridge ignores. Safety holds (actions waiting for Jay's yes) are stored per sender in `texting-auth.json`, so with topics a 👍 in one topic could approve a held action in another. The open-run cap (`MAX_OPEN_RUNS = 4`, `B/engine.ts`) is a constant, settings are global, every run starts in one folder, and there is no quick view of what each conversation is doing.

## Vision

In one bot chat on his phone, Jay keeps several topics going at once. Each is its own conversation with its own Claude process, session, memory, settings, project folder and safety holds. Each topic's name shows at a glance whether it is idle, working, finished, waiting on him or failed. `/status` tells him model, context and cost; a note warns him at 30% context and offers `/handover`. When a topic needs desk work he moves it into a Rex tab on the Mac and later carries on from the phone with nothing lost.

## Out of Scope

- Replacing the ElevenLabs voice (Jay is doing that research elsewhere).
- The catch-all "couldn't make out" voice-failure text (Jay: fine as is).
- Maybe items until Jay says go: T7 spin-off, T12 archiving, `/fork` (see § Maybe).
- The Telegram Mini App behind the menu button (needs a public address; Jay's decision, Q5).
- Yummy and Tasty: nothing reaches them until their LifeOS upgrade and Jay's go (as for Relay+).

## Constraints

- No code until Jay has reviewed Phase 1 (2026-12-13).
- PR 3160's guard and ✅/❌ held actions are kept; nothing from the phone may weaken them (Relay+ decision, 2026-12-05).
- Topics (T1) and per-topic holds (T2) land in the same phase; no build exists with topics on and holds per person.
- The plain chat (no topic) behaves exactly as on `relay-plus`.
- Bridge commands are answered by the bridge, never by the model.
- `garkpit/LifeOS` is public: no tailnet hostname, tailnet IP or secret on the branch. The working plan files live in `~/Projects/RelayFork/specs/`; the repo gets scrubbed copies.
- bun, TypeScript, no GitHub Actions, no Stryker; Jay plays with it rather than soak or automated campaigns.

## Goal

Branch `relay-plus-threads` runs on Mmm with topics as separate conversations, per-topic holds, labels, per-topic settings and folders, `/status`, the context warning, `/handover` and the Rex hand-off, every criterion below checked, and Jay happy with it after playing.

## Criteria

### Phase 1: Each topic its own conversation, with holds per topic (T1, T2, T15)

- [ ] ISC-1: Threaded mode is on for the test bot: getMe reports has_topics_enabled true. (probe: ~/Projects/RelayFork/specs/spikes/G-topics.md records the getMe response with has_topics_enabled: true)
- [ ] ISC-2: The spike records which updates carry message_thread_id in a private chat with topics: messages, callback taps and reactions. (probe: G-topics.md "Update fields" table has a yes/no for message, callback_query and message_reaction)
- [ ] ISC-3: The spike records whether sendMessage, sendChatAction, sendPhoto, sendVoice and sendDocument accept message_thread_id in the private chat and land in that topic. (probe: G-topics.md "Send calls" table has a yes/no for all five)
- [ ] ISC-4: The spike records whether editForumTopic works in the private chat, whether each rename posts a service line, and the rename rate at which Telegram answers 429. (probe: G-topics.md "Topic edits" section answers all three)
- [ ] ISC-5: The spike records whether a run started the bridge's way in a project folder loads that folder's CLAUDE.md, and whether it reads that folder's .claude/settings.json. (probe: G-topics.md "Project folder" section answers both)
- [ ] ISC-6: The spike records whether claude --resume <id> opened interactively and quit keeps the same session id, so a later headless resume sees the turns typed in between. (probe: G-topics.md "Resume round-trip" section answers yes or no with the two session ids)
- [ ] ISC-7: threadIdFor gives a message with a message_thread_id its own thread id, and a message without one keeps today's id. (probe: test topics.test.ts -t "thread id per topic")
- [ ] ISC-8: Two topics get two separate runs in the run pool and two separate Claude session ids. (probe: test topics.test.ts -t "separate runs and sessions")
- [ ] ISC-9: Each topic's written memory lives in its own thread folder, and a fresh session in topic A after the time-to-live is given only topic A's memory. (probe: test topics.test.ts -t "memory per topic")
- [ ] ISC-10: Every reply, typing signal, picture, voice note and file goes back to the topic the message came from. (probe: test topics.test.ts -t "replies land in their topic")
- [ ] ISC-11: A background agent's report goes to the topic that started it. (probe: test topics.test.ts -t "background report to its topic")
- [ ] ISC-12: texting-auth.json keys a hold by sender and topic, and the guard hook reads that same key. (probe: bun test LifeOS/install/hooks/lib/texting-guard-topics.test.ts -t "hold keyed by topic")
- [ ] ISC-13: A ✅ tap approves the hold of the topic its message sits in. (probe: test topics.test.ts -t "tap approves own topic")
- [ ] ISC-14: A 👍 reaction approves only when the bridge's sent-message record places that message in the topic that holds the action. (probe: test topics.test.ts -t "reaction mapped through sent record")
- [ ] ISC-15: Anti: a yes, 👍 or ✅ in topic B never approves topic A's held action. (probe: test topics.test.ts -t "other topic approves nothing")
- [ ] ISC-16: Anti: a reaction or tap whose topic can't be determined approves nothing, and the bridge logs it. (probe: test topics.test.ts -t "unknown topic approves nothing")
- [ ] ISC-17: A refusal in one topic clears only that topic's hold. (probe: test topics.test.ts -t "refusal clears own topic")
- [ ] ISC-18: The whole bridge and guard test suite passes. (probe: bun test LifeOS/install/LIFEOS/RELAY LifeOS/install/hooks → 0 fail)
- [ ] ISC-19: Anti: a chat without topics behaves exactly as on relay-plus: the existing test files are unchanged and pass. (probe: git diff --stat relay-plus -- $(git ls-tree -r --name-only relay-plus B | rg '\.test\.ts$') is empty, and those files pass)
- [ ] ISC-20: Live on Mmm: two topics in the bot chat are answered by two runs. (probe: Mmm log shows run_opened with two distinct topic keys)
- [ ] ISC-21: Jay has tried Phase 1 on Mmm and said go for Phase 2. (probe: rg 'Jay: Phase 1 go' relay-plus-threads.isa.md finds a dated Decisions line)

### Phase 2: Topic labels and Jay's own tags (T3)

- [ ] ISC-22: A label state machine maps idle, busy, finished, waiting and failed to 💤 ⏳ ✅ ❓ ⚠️, driven by run events. (probe: test labels.test.ts -t "state machine")
- [ ] ISC-23: Each label change renames the topic with editForumTopic to "<own tags> <status> <base name>". (probe: test labels.test.ts -t "name format")
- [ ] ISC-24: ✅ and ❓ clear on Jay's next message in that topic; 💤 is set when the run closes at the end of keep-ready time and clears on his next message. (probe: test labels.test.ts -t "clears on next message")
- [ ] ISC-25: /tag 🏠 adds an own tag, /tag alone lists them, /untag 🏠 removes one; own tags sit ahead of the status emoji. (probe: test labels.test.ts -t "own tags")
- [ ] ISC-26: Renames are queued: only the latest state is sent, at most one rename per topic per interval set from the spike, and a 429 waits for its retry_after. (probe: test labels.test.ts -t "rate budget")
- [ ] ISC-27: Anti: the bridge never sends more renames than the budget, even when a run flips state quickly. (probe: test labels.test.ts -t "no rename storm" — 100 flips under a fake clock give at most the budgeted calls)
- [ ] ISC-28: Anti: a name Jay sets by hand in Telegram becomes the new base name and is never overwritten. (probe: test labels.test.ts -t "manual rename kept")
- [ ] ISC-29: The label approach Jay chose after the spike is recorded before label code is written. (probe: rg 'T3 label approach' relay-plus-threads.isa.md finds a dated Decisions line)
- [ ] ISC-30: Live on Mmm: a topic shows ⏳ while working and ✅ when done. (probe: Mmm log shows topic_label ⏳ then ✅ for one topic)

### Phase 3: Per-topic settings, project folder, naming and the open-run cap (T4, T5, T9, T14, T15)

- [ ] ISC-31: /settings inside a topic asks "this topic or everywhere"; a topic choice is stored per topic and beats the default. (probe: test topic-settings.test.ts -t "topic override")
- [ ] ISC-32: Topic overrides cover model and effort; keep-ready and voice fit the same store but are not in the menu yet. (probe: test topic-settings.test.ts -t "override keys")
- [ ] ISC-33: Changing a topic's model or effort closes only that topic's run. (probe: test topic-settings.test.ts -t "closes only own run")
- [ ] ISC-34: The open-run cap is a phone setting (2–8, default 4) in place of the constant MAX_OPEN_RUNS. (probe: test topic-settings.test.ts -t "open run cap setting")
- [ ] ISC-35: A per-topic session time-to-live (6 h default; 24 h, 3 days, 7 days) decides how long the same Claude session resumes. (probe: test topic-settings.test.ts -t "topic ttl")
- [ ] ISC-36: /folder <absolute path>, or the exact text "work in <absolute path>", sets a topic's folder after the bridge checks it is an existing directory inside the allowed roots, and the bridge says what it set. (probe: test topic-settings.test.ts -t "folder set")
- [ ] ISC-37: A topic with a folder starts its run in that folder. (probe: test topic-settings.test.ts -t "run cwd is folder")
- [ ] ISC-38: Changing the folder starts a fresh Claude session given the topic's written memory. (probe: test topic-settings.test.ts -t "folder change fresh session with memory")
- [ ] ISC-39: Anti: a project folder's own .claude/settings.json can't switch off or weaken the guard: a test folder with disableAllHooks true and allow-everything permissions still gets its send held until a yes. (probe: test topic-settings.test.ts -t "folder settings cannot weaken guard")
- [ ] ISC-40: /name ABC, or the text "name this thread ABC", sets the topic's base name. (probe: test topic-settings.test.ts -t "name topic")
- [ ] ISC-41: Automatic naming is a setting, off by default; when on, after Jay's third message it offers a short name as a button and never renames without a tap. (probe: test topic-settings.test.ts -t "auto name offered not applied")
- [ ] ISC-42: Live on Mmm: a topic set to a repo folder starts its run there. (probe: Mmm log shows run_opened with that topic's folder as cwd)

### Phase 4: Status, context warning and handover (T10, T13, T11)

- [ ] ISC-43: /status in a topic shows model, effort, folder, context used (%), the session's cost in £ and last activity. (probe: test status.test.ts -t "status fields")
- [ ] ISC-44: Context used is the last result's input tokens over the model's context window; cost is the run's reported cost converted at a £ rate set in the bridge config. (probe: test status.test.ts -t "context and cost math")
- [ ] ISC-45: Share of the Max plan appears only if a reliable source exists; otherwise the line says "plan share: not available". (probe: test status.test.ts -t "plan share fallback")
- [ ] ISC-46: /status in the General chat lists every topic, one line each. (probe: test status.test.ts -t "status overview")
- [ ] ISC-47: When a topic's context passes the warning level (setting, default 30%), the bridge posts one short note with a Handover button, once per crossing. (probe: test status.test.ts -t "context warning once")
- [ ] ISC-48: /handover (or the button) tells the topic's run to write the project's continuation file in the topic's folder; with no folder set, the bridge asks for one first. (probe: test status.test.ts -t "handover prompt")
- [ ] ISC-49: Live on Mmm: /handover in a topic with a folder leaves a CONTINUATION_<date>_<project>.md in that folder. (probe: ls <folder>/CONTINUATION_*.md on Mmm shows a file dated that day)

### Phase 5: Open a topic in Rex, and bring it back (T6)

- [ ] ISC-50: /rex on (or its menu button) closes the topic's headless run and opens claude --resume <session> in a Rex tab in the topic's folder, on the bridge's own Mac. (probe: test rex-handoff.test.ts -t "hand to rex")
- [ ] ISC-51: The topic gets the "🖥️ now open in Rex on <Mac>" note and the 🖥️ label. (probe: test rex-handoff.test.ts -t "rex note and label")
- [ ] ISC-52: /rex on while a turn is running waits for it to finish, and says so, instead of cutting it off. (probe: test rex-handoff.test.ts -t "busy hand-off waits")
- [ ] ISC-53: Anti: a hold that is open when the topic goes to Rex is cleared, so no later tap approves it. (probe: test rex-handoff.test.ts -t "hold cleared on hand-off")
- [ ] ISC-54: While Rex has the topic, a Telegram message there gets a "Bring it back?" button and no headless turn runs. (probe: test rex-handoff.test.ts -t "bring it back offered")
- [ ] ISC-55: Anti: the bridge never runs a headless turn on a session open in Rex, from any path: new message, tap, reaction or background report. (probe: test rex-handoff.test.ts -t "never two writers")
- [ ] ISC-56: Bring it back, /rex off, or quitting Claude in the Rex tab returns the topic; quitting is noticed within 10 seconds. (probe: test rex-handoff.test.ts -t "three ways back")
- [ ] ISC-57: Back in Telegram, the next turn resumes the same session and can answer about what was said in Rex. (probe: test rex-handoff.test.ts -t "same session after rex")
- [ ] ISC-58: Live on Mmm: a round trip Telegram → Rex → Telegram on one session. (probe: Mmm log shows rex_opened then rex_returned for one topic with the same session id)

### Validation

- [ ] ISC-59: Every bridge and guard test passes on the finished branch. (probe: bun test LifeOS/install/LIFEOS/RELAY LifeOS/install/hooks → 0 fail)
- [ ] ISC-60: The plan pair is clean. (probe: bun ~/.claude/skills/_BLUEPRINT/Tools/IsaSync.ts ~/Projects/RelayFork/specs/relay-plus-threads.html --lint exits 0)
- [ ] ISC-61: Anti: nothing on the pushed branch carries the tailnet hostname or a 100.x tailnet address. (probe: git grep -nE 'tail[0-9a-f]{5,}\.ts\.net|\b100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]+\.[0-9]+' origin/relay-plus-threads finds nothing)
- [ ] ISC-62: Anti: no voice-engine replacement and no change to the catch-all "couldn't make out" text. (probe: git diff relay-plus...relay-plus-threads -- B/voice.ts is empty)
- [ ] ISC-63: Anti: none of the Maybe items (spin-off, archiving, /fork) is built without Jay's go. (probe: rg -n 'createForumTopic|closeForumTopic|fork-session' B finds nothing, unless § Decisions records Jay's go)
- [ ] ISC-64: Anti: no secret reaches the public branch. (probe: gitleaks git --log-opts="relay-plus..relay-plus-threads" . reports no leaks)

## Maybe (parked: Jay wants to understand these first; no ISCs until he says go)

- T7. "Spin this off": a new topic from one message via createForumTopic (Bot API 9.4), seeded with that message. Proposed as a `/spin` reply command rather than a button on every message.
- T12. Archiving quiet topics: a 🗄️ label and a one-line summary after N quiet days; never deletes, never uses Telegram's close-topic; writing in it brings it back.
- `/fork`: a new topic from a full copy of this topic's session (`claude --resume <id> --fork-session`); holds not copied.

## Features

| Feature | Ideas | Phase | ISCs |
|---|---|---|---|
| Topic as the conversation key | T1, T15 | 1 | ISC-1–11, 18–21 |
| Held actions per topic | T2 | 1 | ISC-12–17 |
| Topic labels and own tags | T3 | 2 | ISC-22–30 |
| Per-topic settings and open-run cap | T4, T5, T15 | 3 | ISC-31–35 |
| Project folder per topic | T9 | 3 | ISC-36–39, 42 |
| Naming topics | T14 | 3 | ISC-40–41 |
| /status | T10 | 4 | ISC-43–46 |
| Context warning and /handover | T13, T11 | 4 | ISC-47–49 |
| Rex hand-off | T6 | 5 | ISC-50–58 |
| Branch hygiene | — | all | ISC-59–64 |

## Test Strategy

| ISC | Phase | Probe |
|---|---|---|
| ISC-1 | P1 | G-topics.md records getMe has_topics_enabled: true |
| ISC-2 | P1 | G-topics.md "Update fields" table complete |
| ISC-3 | P1 | G-topics.md "Send calls" table complete |
| ISC-4 | P1 | G-topics.md "Topic edits" answers all three |
| ISC-5 | P1 | G-topics.md "Project folder" answers both |
| ISC-6 | P1 | G-topics.md "Resume round-trip" answered with ids |
| ISC-7 | P1 | test topics.test.ts -t "thread id per topic" |
| ISC-8 | P1 | test topics.test.ts -t "separate runs and sessions" |
| ISC-9 | P1 | test topics.test.ts -t "memory per topic" |
| ISC-10 | P1 | test topics.test.ts -t "replies land in their topic" |
| ISC-11 | P1 | test topics.test.ts -t "background report to its topic" |
| ISC-12 | P1 | bun test hooks/lib/texting-guard-topics.test.ts -t "hold keyed by topic" |
| ISC-13 | P1 | test topics.test.ts -t "tap approves own topic" |
| ISC-14 | P1 | test topics.test.ts -t "reaction mapped through sent record" |
| ISC-15 | P1 | test topics.test.ts -t "other topic approves nothing" |
| ISC-16 | P1 | test topics.test.ts -t "unknown topic approves nothing" |
| ISC-17 | P1 | test topics.test.ts -t "refusal clears own topic" |
| ISC-18 | P1 | bun test LifeOS/install/LIFEOS/RELAY LifeOS/install/hooks → 0 fail |
| ISC-19 | P1 | existing relay-plus test files unchanged and passing |
| ISC-20 | P1 | Mmm log: run_opened with two distinct topic keys |
| ISC-21 | P1 | Decisions line "Jay: Phase 1 go" |
| ISC-22 | P2 | test labels.test.ts -t "state machine" |
| ISC-23 | P2 | test labels.test.ts -t "name format" |
| ISC-24 | P2 | test labels.test.ts -t "clears on next message" |
| ISC-25 | P2 | test labels.test.ts -t "own tags" |
| ISC-26 | P2 | test labels.test.ts -t "rate budget" |
| ISC-27 | P2 | test labels.test.ts -t "no rename storm" |
| ISC-28 | P2 | test labels.test.ts -t "manual rename kept" |
| ISC-29 | P2 | Decisions line "T3 label approach" |
| ISC-30 | P2 | Mmm log: topic_label ⏳ then ✅ |
| ISC-31 | P3 | test topic-settings.test.ts -t "topic override" |
| ISC-32 | P3 | test topic-settings.test.ts -t "override keys" |
| ISC-33 | P3 | test topic-settings.test.ts -t "closes only own run" |
| ISC-34 | P3 | test topic-settings.test.ts -t "open run cap setting" |
| ISC-35 | P3 | test topic-settings.test.ts -t "topic ttl" |
| ISC-36 | P3 | test topic-settings.test.ts -t "folder set" |
| ISC-37 | P3 | test topic-settings.test.ts -t "run cwd is folder" |
| ISC-38 | P3 | test topic-settings.test.ts -t "folder change fresh session with memory" |
| ISC-39 | P3 | test topic-settings.test.ts -t "folder settings cannot weaken guard" |
| ISC-40 | P3 | test topic-settings.test.ts -t "name topic" |
| ISC-41 | P3 | test topic-settings.test.ts -t "auto name offered not applied" |
| ISC-42 | P3 | Mmm log: run_opened with the topic's folder as cwd |
| ISC-43 | P4 | test status.test.ts -t "status fields" |
| ISC-44 | P4 | test status.test.ts -t "context and cost math" |
| ISC-45 | P4 | test status.test.ts -t "plan share fallback" |
| ISC-46 | P4 | test status.test.ts -t "status overview" |
| ISC-47 | P4 | test status.test.ts -t "context warning once" |
| ISC-48 | P4 | test status.test.ts -t "handover prompt" |
| ISC-49 | P4 | CONTINUATION_*.md in the topic's folder on Mmm |
| ISC-50 | P5 | test rex-handoff.test.ts -t "hand to rex" |
| ISC-51 | P5 | test rex-handoff.test.ts -t "rex note and label" |
| ISC-52 | P5 | test rex-handoff.test.ts -t "busy hand-off waits" |
| ISC-53 | P5 | test rex-handoff.test.ts -t "hold cleared on hand-off" |
| ISC-54 | P5 | test rex-handoff.test.ts -t "bring it back offered" |
| ISC-55 | P5 | test rex-handoff.test.ts -t "never two writers" |
| ISC-56 | P5 | test rex-handoff.test.ts -t "three ways back" |
| ISC-57 | P5 | test rex-handoff.test.ts -t "same session after rex" |
| ISC-58 | P5 | Mmm log: rex_opened then rex_returned, same session id |
| ISC-59 | V | bun test LifeOS/install/LIFEOS/RELAY LifeOS/install/hooks → 0 fail |
| ISC-60 | V | IsaSync.ts --lint exits 0 |
| ISC-61 | V | git grep for tailnet host / 100.x on origin/relay-plus-threads finds nothing |
| ISC-62 | V | git diff relay-plus...relay-plus-threads -- B/voice.ts empty |
| ISC-63 | V | rg createForumTopic/closeForumTopic/fork-session in B finds nothing |
| ISC-64 | V | gitleaks over relay-plus..relay-plus-threads: no leaks |

## Decisions

- 2026-12-13: Jay approved pushing `relay-plus-threads` (made from `relay-plus` at 5b99864) with the plan files in `RelayPlus/specs/`, tailnet hostname and IP replaced by placeholders. Done: commit 1b81cfa, confirmed with `git ls-remote`.
- 2026-12-13: Jay: no code until he has reviewed Phase 1.
- 2026-12-13: Jay: out of scope are replacing the ElevenLabs voice and the catch-all "couldn't make out" text.
- 2026-12-13: Jay: Agreed T1–T6, T9–T11, T13–T15; Maybe T7, T12, `/fork` (wants to understand them first). T8 does not appear in the ideas list; treated as dropped (Q8).
- 2026-12-13: Jay: prefers `/status` and/or the Mini App over a pinned message (T10). Plan ships `/status`; the Mini App waits for its own decision because it needs a public address (Q5).
- 2026-12-13 [auto]: T1 and T2 land in the same phase, so no build has topics on with holds per person. (blast: low)
- 2026-12-13 [auto]: The working plan files live in `~/Projects/RelayFork/specs/` (they keep real addresses); the repo's `RelayPlus/specs/` holds scrubbed copies (Q9). (blast: low)
- 2026-12-13 [auto]: A folder change starts a fresh Claude session seeded from the topic's written memory, because Claude Code stores sessions per folder. (blast: low)
- 2026-12-13 [auto]: The Rex hand-off opens on the bridge's own Mac only, because the session files live there. (blast: low)
- 2026-12-13 proposed, awaiting Jay: Q1 private chat in threaded mode (forum group as fallback); Q3 PIN unlock stays per person while holds go per topic; Q6 folders under ~/Projects plus configured roots; Q7 Bring-it-back waits while Rex is mid-turn.

## Changelog

- 2026-12-13: Created from `relay-plus-threads.ideas.md` (T1–T15). 64 ISCs minted in document order across five phases plus validation, 12 of them Anti.

## Verification

None yet: nothing is built.
