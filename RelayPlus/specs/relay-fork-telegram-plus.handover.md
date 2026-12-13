# Handover: Relay+ (relay-fork-telegram-plus)

**Say "resume relay-fork-telegram-plus" (or "resume Relay+") to pick this up.**

Relay+ is Jay's own fork of LifeOS's built-in texting bridge. It starts from pull request 3160 (photomohsen's Telegram transport for LIFEOS/RELAY) and adds the best of Jay's old Pulse Telegram bridge: streaming replies, JVOS speech-to-text, ElevenLabs/Fish spoken replies, `[[IMG]]` pictures, rich LifeOS context, Opus and background agents. It also adds the best of his Relayer project: warm runs, time lines on every message, and a `/settings` menu. Plus fixes for what the 5 Dec 2026 live test found. It is built as branch `relay-plus` on `garkpit/LifeOS` and deployed by a reversible patch tool.

**Build and test Mac: Mmm** (LifeOS 8.761.0, bot @Mai_Mmm_bot since 6 Dec), giving a fully working version to play with. **Yummy and Tasty are not touched** until Jay has upgraded them to the latest LifeOS and says go (amendment 2). There's no soak and no automated test campaign: Jay uses it and fixes bugs as he finds them. `../START-HERE.md` has the first steps on Mmm.

## The three files

| File | Role |
|---|---|
| `relay-fork-telegram-plus.handover.md` | **Read first.** This file: what it is, where it stands, how to resume. |
| `relay-fork-telegram-plus.isa.md` | **System of record.** Criteria (97 minted, 2 dropped), state, probes, decisions, changelog, verification. Adopt it as the run's working ISA. |
| `relay-fork-telegram-plus.html` | Narrative, phase-by-phase plan, open decisions, engine sketch. Status markers are read-only reflections of the ISA. |

## Current state

<!-- isa-state:begin -->
phase: building | progress: 45/94 (97 minted, 3 dropped) | updated: 2026-12-05T07:05:00Z
next: ISC-9 — [DROPPED 2026-12-05 — Jay: "don't worry about the fish api key, just pretend it's there. don't worry
<!-- isa-state:end -->

## Resume protocol

1. Read `relay-fork-telegram-plus.isa.md` in full (Decisions especially).
2. Run `bun ~/.claude/skills/_BLUEPRINT/Tools/IsaSync.ts ~/Projects/RelayFork/specs/relay-fork-telegram-plus.html --adopt-check`. If it exits 3, stop and reconcile the parallel ISA it names. Otherwise adopt the sidecar as the working ISA.
3. Open the HTML for the narrative and the open decisions (Notes → Open decisions for Jay).
4. Continue at the first unchecked ISC. Phase 0's spikes come first; a failed spike becomes an Update Plan amendment before Phase 1.
5. At each phase exit, tick ISCs in the ISA with evidence, then run `bun ~/.claude/skills/_BLUEPRINT/Tools/IsaSync.ts <plan.html>` and `--lint`.

## Key decisions and warnings

- **Core design:** one long-lived Claude Code process per conversation (`--input-format stream-json`, `--include-partial-messages`) replaces PR 3160's one process per text. That gives warm runs, streaming and background agents in one change, and a strict queue gives each text its own reply. Spikes A–C must prove it first.
- **Safety is not negotiable:** the texting guard, rings and ✅/❌ held actions stay. Nothing from the phone (settings, menus, the agent picker) may switch them off. Settings live in a guard-LOCKED `USER/RELAY/state/chat-settings.json`, never in `bridge-config.json`.
- **Speech-to-text is JVOS STT on Yummy**, reached from Mmm at `https://yummy.<your-tailnet>.ts.net:47000/v1`, an OpenAI-style endpoint (`POST /audio/transcriptions`, multipart `file` + `model`, bearer token from `~/.config/jaysveryownstt/token`). On 5 Dec it still timed out from Mmm at the TCP level, though Tailscale ping worked (ISC-97). Until then voice notes get "voice transcription is offline". Don't add other engines and don't change JVOS.
- **Bridge state is per-Mac:** `/RELAY` is in Mmm's USER `.stignore` (ISC-96, done). Yummy and Tasty need the same line, and their synced copies removed, before their bridges start (ISC-81).
- **Fish only on `s2.1-pro-free`.** LifeOS's FishTTS defaults to `drama-3`, which is paid. ElevenLabs is the default voice engine.
- **Defaults:** Opus at medium effort for texts. The background-agent picker asks; with no tap in 120 s it uses Opus at high effort.
- **Where things are now (6 Dec 2026, read this first):**
  - **Source of truth:** branch `relay-plus` in `~/Projects/RelayFork/LifeOS` (pushed to public `garkpit/LifeOS`), head `5322d87` at publish. Edit here, never in Relayer.
  - **Published:** `github.com/garkpit/Relayer`, folder `lifeos8/` (commit `2082371`). It's a generated copy: five patches against LifeOS `94bd8f2`, `install.ts`, README. The Mai on Yummy owns that repo and publishes only on Jay's word. A new version means a fresh `lifeos8.tgz` plus `git bundle create … 94bd8f2..relay-plus` in `~/relay-handoff`, then telling Jay.
  - **Build folder:** `~/Projects/RelayFork/lifeos8/`. To rebuild after new commits:
    - `0001`–`0004` stay as they are.
    - Regenerate `patches/0005-relay-plus.patch`: keep its header, then `git diff --full-index e849f1c relay-plus`.
    - Bump `VERSION`.
  - **Installed on Mmm with that installer:** `bun ~/Projects/RelayFork/lifeos8/install.ts status|update|restore`, with backups in `~/.lifeos8-telegram/`. The old `~/relayplus-install` scripts and `ops/Deploy.ts` are retired.
  - **The bot is now @Mai_Mmm_bot** (job `com.lifeos.relay`). The old Pulse bridge's plist is still in LaunchAgents but not loaded.
- **Working on Relay+ from the phone, through Relay+ itself:**
  - Editing, testing and committing are safe.
  - `install.ts update` restarts the very bridge you are talking through. The reply to that text may be lost; the next text resumes the conversation.
  - If the new code doesn't start, the phone link is down until someone runs `bun ~/Projects/RelayFork/lifeos8/install.ts restore` at Mmm (a terminal, or the Yummy Mai typing into Mmm's Rex). So run the tests (`CLAUDE_CONFIG_DIR="$PWD" bun test LIFEOS/RELAY/bridge LIFEOS/RINGS hooks/lib/texting-guard-relayplus.test.ts hooks/lib/texting-guard-telegram.test.ts` in `LifeOS/install`) and `install.ts update --dry-run` first.
  - The texting guard will hold `git push`, `launchctl` and similar for a ✅.
- **Jay-gated:** touching Yummy or Tasty (only after their LifeOS upgrade), disabling any old Pulse bridge, archiving Relayer, and anything that costs money. Building and deploying on Mmm is approved.
- **Jay's answers:**
  - Amendment 1:
    - The public fork is fine.
    - A Mac needs LifeOS 8.
    - The spoken text is the model's own `SPOKEN:` line.
    - No soak and no automated test campaigns.
  - Amendment 2:
    - Develop on Mmm.
    - Add `/RELAY` to the ignore list.
    - Reach Yummy's JVOS over Tailscale.
- **Open items (6 Dec):**
  - ISC-46: the assistant still opens TELOS for the full goal text. Jay hasn't chosen between adding the full Active Goals text to the block and rewording the criterion.
  - One real text has not yet been answered on the final install.
  - Offering the work upstream is Jay's call.
- **Environment notes (5 Dec):**
  - The OpenAI key in `~/.claude/.env` is deactivated, so the plan's images are placeholders.
  - Yummy's old-bridge copy (the newest) hasn't been read. `reference/old-bridge-feature-map.md` maps Mmm's older legacy copy. When Yummy is reachable (Rex or a hand copy), diff `~/.claude/LIFEOS/PULSE/modules/telegram.ts` against it before Phases 2 and 4–7.
  - Mmm can't build the Relay host app (old Command Line Tools); a plain launchd plist is used instead (ISC-78).
