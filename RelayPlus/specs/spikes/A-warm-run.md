# Spike A — warm stream-json run (ISC-4) · PASS

**Date:** 2026-12-05, Mmm, Claude Code 2.1.337, model `haiku`.
**Harness:** `~/Projects/RelayFork/spikes/warm.ts` (raw events in `spikes/out/A-warm-run.jsonl`).

## Setup

One `claude` process with the PR's argv plus stream-json input and partial messages:

```
--print --model haiku --input-format stream-json --output-format stream-json --include-partial-messages --verbose
--system-prompt-snapshot off --setting-sources user --settings <GUARD_SETTINGS> --strict-mcp-config
--mcp-config {"mcpServers":{}} --allowedTools "<session.ts ALLOWED_TOOLS>" --append-system-prompt …
```

The env was scrubbed as in `session.ts`: no CLAUDECODE or ANTHROPIC_*, and `LIFEOS_TEXTING_SESSION`, `LIFEOS_TEXTING_STATE` and `LIFEOS_TEXTING_GUARD_OWNED=1` set. The guard is the branch's `TextingGuard.hook.ts --relay` with a scratch state folder. The cwd is `~/.claude`.

Three user lines went in, each written only after the previous `result`, which is the strict queue Phase 1 will use.

## Result

| Turn | Line | First text delta | Result | Deltas |
|---|---|---|---|---|
| 1 (cold) | "Say the word apple." | 2 760 ms | 3 044 ms | 1 |
| 2 (warm) | "Now say banana." | 994 ms | 1 261 ms | 1 |
| 3 (warm) | "What were the two words you said?" | 777 ms | 1 193 ms | 2 |

- **3 results, one per line**, exit 0. Context carried over: turn 3 answered "apple" and "banana".
- **The warm turns took 1.2 s against 3.0 s cold**, about 60% less (Haiku; desk hooks on).
- Text deltas are `stream_event` → `content_block_delta` → `text_delta`. Haiku's one-word replies arrive in 1–2 deltas. Longer replies in Spikes B–E gave 7–21 deltas.
- Other `system` events seen: `ui_log`, `status`, `thinking_tokens`, `session_title_changed`. The engine can ignore them.

## For Phase 1

- Hold stdin open between turns, and write the next queued text only after a `result` (ISC-12).
- `--allowedTools` is required. Without it, print mode denies Bash at the CLI's own permission prompt (seen in B).
