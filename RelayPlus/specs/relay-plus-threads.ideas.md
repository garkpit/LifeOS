# Relay+ Telegram threads: ideas list

> **Next (2026-12-13):** Jay approved: push branch `relay-plus-threads` (made locally from `relay-plus` at 5b99864, not yet pushed) with these plan files in it, then roll this list into a proper blueprint/ISA in a Rex session. The repo (garkpit/LifeOS) is public: replace the tailnet hostname and tailnet IP in the copies with placeholders before committing. Out of scope: replacing the ElevenLabs voice (Jay doing R&D elsewhere) and the catch-all "couldn't make out" text (Jay: fine as is).

Started 2026-12-13 from Jay's Telegram discussion. Nothing built yet; review before any code.

## Agreed
- T1. Telegram threaded mode: each topic is its own conversation (own Claude Code process and session). Topics stay fully separate; LifeOS memory is shared anyway.
- T2. Safety: held actions waiting for a yes are tracked per topic, never per person, so a 👍 in one topic can't approve another topic's action.
- T3. Topic labels (emoji prefix on the topic name, set by the bridge with editForumTopic):
  - 💤 idle (its Claude process closed; ties to the keep-ready setting, e.g. 1 hour). Jay's next message there clears it.
  - ⏳ busy / working in the background
  - ✅ finished, result waiting to be read
  - ❓ waiting on Jay (a question or a held action)
  - ⚠️ failed or stopped
  - Jay's own tags via a command (e.g. `/tag 🏠`), which the bridge keeps ahead of the status emoji
  - Check first: does each rename drop a "topic renamed" line into the chat? Telegram also limits how often topics can be edited.
- T4. Per-topic overrides of the phone settings: model, effort (later voice, keep-ready). The default settings still apply everywhere else.
- T5. Open-run cap (MAX_OPEN_RUNS, now hard-coded at 4 in bridge/engine.ts) becomes a phone setting.

- T6. Show a topic's session in Rex, on/off per topic (Jay: good). The bridge handles it as a menu command, never the model. On: the topic stays in Telegram with a note "🖥️ now open in Rex on <Mac>" and a 🖥️ label; the headless process closes and `claude --resume <session>` opens in a Rex tab. While Rex has it, a Telegram message there gets a "Bring it back?" button rather than a second writer. Off, any of: tap Bring it back, `/rex off`, or quit Claude in the Rex tab (the bridge notices the tab close). The topic then carries on knowing everything said in Rex, because it is the same session.
- T9. Topic tied to a project folder, set and changed by Jay at any time ("work in /Users/Jay/Projects/HermesArea-DEV"), so it starts in that repo and loads its CLAUDE.md (Jay: brilliant, wanted).
- T10. Status per topic: model, effort, context used, cost in £ and share of the Max plan, last activity. Jay prefers a `/status` command and/or the Mini App behind the chat's menu button (bottom left) over a pinned message.
- T11. `/handover` writes the project's continuation file from the topic (Jay: wanted generally).
- T13. Context warning: a short note in the topic when its context passes a set limit, default 30% (Jay's rule), adjustable, offering /handover.
- T14. Name a topic on request ("name this thread ABC"); automatic naming as an optional extra, since the first message is often not what the topic is about.
- T15. Coming back to a 💤 topic: under the session time-to-live (SESSION_TTL_MS, 6 hours in bridge/session.ts) the same Claude session resumes with everything. After that a fresh session starts from the bridge's own written memory of the thread (summaries plus every message retrievable whole). Option: a longer per-topic time-to-live, kept in check by T13.

## Maybe (Jay wants to understand better first)
- T7. "Spin this off" button on any message, creating a new topic from it (createForumTopic, Bot API 9.4).
- T12. Archiving quiet topics: never deletes anything. At most a 🗄️ label plus a one-line summary; writing in the topic brings it back. The chat history and session files stay on the Mac.
- `/fork` to branch a topic.
