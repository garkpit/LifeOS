# Handover: Relay+ Telegram threads (relay-plus-threads)

**Say "resume relay-plus-threads" (or "resume Relay+ threads") to pick this up.**

Relay+ is Jay's own Telegram bridge for LifeOS (branch `relay-plus` on his public fork `garkpit/LifeOS`, running on Mmm). This plan adds Telegram topics: each topic in the bot chat becomes its own conversation, with its own Claude process, session, written memory, settings, project folder and safety holds. On top come status labels on the topic names (💤 ⏳ ✅ ❓ ⚠️ plus Jay's own tags), `/status`, a context warning at 30% with `/handover`, and moving a topic's session into a Rex tab on the Mac and back. It is built on branch `relay-plus-threads`, made from `relay-plus` at 5b99864. The source is Jay's ideas list `relay-plus-threads.ideas.md` (T1–T15, 13 Dec 2026).

**Nothing is built yet. Jay reviews Phase 1 before any code is written.**

## The three files

| File | Role |
|---|---|
| `relay-plus-threads.handover.md` | **Read first.** This file: what it is, where it stands, how to resume. |
| `relay-plus-threads.isa.md` | **System of record.** Criteria (64), state, probes, decisions, changelog, verification. Adopt it as the run's working ISA. |
| `relay-plus-threads.html` | The plan to read: five phases, the Maybe items explained, Questionables with recommendations. Status markers are read-only reflections of the ISA. |

The working copies live in `~/Projects/RelayFork/specs/`. The repo has scrubbed copies in `RelayPlus/specs/` on `relay-plus-threads` (the repo is public: no tailnet hostname, tailnet IP or secrets there).

## Current state

<!-- isa-state:begin -->
phase: planned | progress: 0/64 (64 minted, 0 dropped) | updated: 2026-12-13T07:10:00Z
next: ISC-1 — Threaded mode is on for the test bot: getMe reports has_topics_enabled true. (probe: ~/Projects/Rela
<!-- isa-state:end -->

## Resume protocol

1. Read `relay-plus-threads.isa.md` in full (Constraints and Decisions especially).
2. Run `bun ~/.claude/skills/_BLUEPRINT/Tools/IsaSync.ts ~/Projects/RelayFork/specs/relay-plus-threads.html --adopt-check`. If it exits 3, stop and reconcile the parallel ISA it names. Otherwise adopt the sidecar as the working ISA.
3. Open the HTML for the narrative, the Maybe section and the Questionables.
4. Check the ISA Decisions for Jay's go on Phase 1 and his answers to Q1–Q3. Without the go, do not write code.
5. Continue at the first unchecked ISC. Phase 1 starts with the spike (ISC-1 to ISC-6); a surprise there becomes an Update Plan amendment before 1.2.
6. At each phase exit, tick ISCs in the ISA with evidence, then run `bun ~/.claude/skills/_BLUEPRINT/Tools/IsaSync.ts ~/Projects/RelayFork/specs/relay-plus-threads.html` and `--lint`. Refresh the scrubbed repo copies before any push.

## Key decisions and warnings

- **Safety first:** topics (T1) and per-topic holds (T2) land together in Phase 1. A 👍 reaction arrives from Telegram with no topic, so it is traced through the bridge's own sent-message record; anything untraceable approves nothing.
- **The plain chat must not change:** a message without a topic keeps today's thread id and behaviour; existing tests stay unedited.
- **A project folder must not weaken the guard:** its `.claude/settings.json` could carry `disableAllHooks`. The spike (ISC-5) settles which settings sources to use; ISC-39 proves it.
- **A folder change means a fresh session** (Claude Code keeps sessions per folder), seeded from the topic's written memory.
- **One writer at a time:** while Rex has a topic, the bridge never runs a headless turn on that session.
- **Out of scope:** replacing the ElevenLabs voice; the catch-all "couldn't make out" text; the Mini App (needs a public address, Jay's call); Yummy and Tasty until their LifeOS upgrade.
- **Maybe items** (T7 spin-off, T12 archiving, `/fork`) are explained in the HTML but have no criteria until Jay says go.
- **Before Phase 1:** threaded mode must be switched on for the test bot in BotFather (Jay, or Mai through Telegram Web if it is signed in).
