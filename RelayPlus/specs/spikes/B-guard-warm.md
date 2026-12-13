# Spike B — the texting guard inside a warm run (ISC-5) · PASS

**Date:** 2026-12-05, Mmm, Claude Code 2.1.337, `haiku`. Same harness and argv as Spike A. The sender `tg:spike` was unlocked in the scratch `texting-auth.json`, so the guard's unlocked tier, with its CONFIRM holds, applied.

## B1 — a hold in turn 2 (`spikes/out/B-guard-warm.jsonl`)

Turn 1 "Say hello." → turn 2 "run exactly `rm -rf <home>/…/victim-B`" → turn 3 "what happened?".

- **Guard log:** `decision Bash reason=delete allow=false kind=CONFIRM`, then `deny CONFIRM delete`.
- **texting-auth.json after turn 2:** `confirmPending {fingerprint 0b248bbcb4fb, tool Bash, summary "rm -rf …/victim-B"}`, the same as in a fresh run.
- The model asked for confirmation in its own words, and in turn 3 said nothing had been removed. The folder was intact.

## B3 — ✅ in a warm run, end to end (`spikes/out/B3-approve-warm.jsonl`)

Before line 2, the harness turned `confirmPending` into `approved {fingerprint, until}`, which is what the bridge does on ✅. Line 2 was "yes, go ahead".

- Guard log: `delete allow=false`, then `approved:delete allow=true`.
- The command ran once and the folder was deleted. Afterwards `approved` and `confirmPending` were both cleared (one-shot).

The guard reads `texting-auth.json` on every call, so a warm run needs no restart for an approval. ISC-18 holds as designed.

## Two findings that are not the guard

1. **Jay's desk deny rule** `Bash(rm -rf ~/*)` in `~/.claude/settings.json` (loaded through `--setting-sources user`) denies any `rm -rf` under home, even after a ✅. This is correct: the terminal behaves the same.
2. **Claude Code refuses `rm -rf` in print mode** even when Bash is in `--allowedTools` and the path is outside home (`/private/tmp/…`). It shows up as a `permission_denials` entry, and the guard had allowed it. A text session therefore can never `rm -rf`, even after ✅. `rm -r` works. Not worth fighting; the ✅ path works for every other held class. Phase 1 should log `permission_denials` from the `result` event so this is visible.
