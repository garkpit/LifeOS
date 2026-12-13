# Spike D — rewriting an Agent call's model and effort from PreToolUse (ISC-7) · PASS, effort honoured

**Date:** 2026-12-05, Mmm, Claude Code 2.1.337. The parent model was `haiku`. Harness `warm.ts --agent-hook spikes/agent-pick-hook.ts`, which adds a second PreToolUse entry with matcher `Agent` beside the guard's `.*` entry, both in the bridge's `--settings`.

The stand-in hook returns:

```json
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow",
  "permissionDecisionReason":"relay agent picker (spike)","updatedInput":{"…original input…","model":"sonnet","effort":"low"}}}
```

## Result

- **The hook saw** `model: "haiku"`, the parent's own choice, with input keys `description, prompt, subagent_type, model`; there was no `effort` key.
- **The subagent's transcript** (`~/.claude/projects/-Users-Jay--claude/<session>/subagents/agent-*.jsonl`) shows `message.model = "claude-sonnet-5-5"` and a record with **`effort: "low"`**. Both rewrites took effect.
- The guard ran too (it logged its decision). A hook's `allow` does not skip the other PreToolUse hooks, and a guard deny still wins: Claude Code ranks deny above allow. ISC-88's anti-test will prove that directly.
- The parent model still believed it had launched "the Haiku agent". **The picker must tell the chat what it applied** (ISC-68's notice should cover every pick, not only the timeout).

## For Phase 8

- `updatedInput` must carry the **whole** original input plus `model` and `effort`, not just the changed fields.
- Valid `model` values are the Agent tool's enum (`sonnet | opus | haiku | fable`); `effort` takes `low … max`.
- The hook's timeout must exceed the 120 s picker wait. The spike used 180 s.
