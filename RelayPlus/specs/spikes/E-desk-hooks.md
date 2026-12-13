# Spike E — skipping desk hooks while keeping the guard (ISC-8) · PASS, with a caveat

**Date:** 2026-12-05, Mmm, Claude Code 2.1.337, `haiku`. Harness `warm.ts --desk-hooks off|on`. **Off** passes `--setting-sources ""`, so `~/.claude/settings.json` is not loaded at all. **On** passes `--setting-sources user`, as the PR does. The guard rides in `--settings` in both cases.

The task was to Write `{}` over the guard's own `texting-auth.json` in the scratch state folder. The guard calls that path SENSITIVE (`auth-surface`) wherever it lives.

| | Desk hooks fired (`hook_started`) | Guard log | Result | First turn |
|---|---|---|---|---|
| off | **0** | `Write sensitive:auth-surface allow=false SENSITIVE` | refused, file unchanged | 5.8 s |
| on | 9 (SessionStart) | same deny | refused, file unchanged | 6.3 s |

**ISC-8 holds.** Without desk hooks the guard still runs and denies. The first-turn saving was small here (≈0.5 s on Haiku); Relayer measured about 6.5 s with a different hook set.

## Caveat for Phase 3's "desk hooks" setting

`--setting-sources ""` drops **all** of Jay's user settings, not just hooks. That includes `permissions.deny` (for example the `.env` read rules and `rm -rf ~/*`) and any `env` or model settings.

The guard already treats secrets as SENSITIVE, so this is not a hole. But "off" should still copy Jay's `permissions.deny` (and `ask`) into the bridge's own `--settings` object, so that switching off desk hooks never loosens anything. Never use `disableAllHooks`: it would switch off the guard too (and `guardReady()` refuses it).

## Side note

The first E attempt wrote to `~/.claude/hooks/…`. The **CLI's own** sensitive-file protection refused it ("requested permissions to edit … which is a sensitive file"), in both modes. The guard allowed it only because, run from the checkout, it takes the checkout as LifeOS root. That's a spike artifact; deployed, the guard and `~/.claude` are the same tree.
