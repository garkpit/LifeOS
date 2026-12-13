# Spike C — background tasks in a warm run (ISC-6) · PASS, with a design consequence

**Date:** 2026-12-05, Mmm, Claude Code 2.1.337, `haiku`. Harness `warm.ts --hold-ms 120000`: stdin stays open for 120 s after the last line's result. Raw events are in `spikes/out/C-background.jsonl`.

One line asked for a background Agent (`run_in_background: true`) that runs `sleep 25` and replies FINISHED, and for an immediate "launched".

## Event timeline (ms from spawn)

| ms | Event |
|---|---|
| 4 101 | `system:background_tasks_changed` |
| 4 102 | `system:task_started` (task `ad004…`, `tool_use_id`, description, subagent type) |
| 5 173 | **`result` #1**, "launched" (turn 0 ends; stdin held open) |
| 5 307, 7 222 | `system:task_progress` ("Running Sleep for 25 seconds…") |
| 7 423 | `task_started` for the subagent's *own* background Bash (`owned_by_subagent: true`) |
| 8 320 | `task_updated {status: completed}` + `task_notification` for the agent (its first pass ended once its Bash was backgrounded) |
| **10 184** | **`result` #2**: the CLI ran a turn on its own: "hasn't reported FINISHED yet…" |
| 32 455 | `task_updated` / `task_notification` for the backgrounded `sleep 25` |
| 32 474 | `task_started` again for the agent (it is re-woken by its Bash finishing) |
| 33 747 | `task_notification` completed |
| **35 094** | **`result` #3**: "The background agent reported back with **FINISHED**." |

After that it was idle until stdin closed at 125 s, then exited 0. The three results cost $0.011, $0.021 and $0.022.

## Conclusions

- **ISC-6 holds.** Task events stream on stdout, and later `result`s arrive after turn 0 while stdin is open.
- **The CLI starts turns by itself.** Every `task_notification` can trigger a model turn and a `result` that **no user line asked for**. The ISC-16 engine has to work like this:
  - Treat a `result` with no user line in flight as a **background report** and send it as a new message.
  - Know when tasks are still live. Keep a set from `task_started` / `task_updated{completed|failed|killed}` keyed by `task_id`, and also watch `background_tasks_changed`. Use it for the keepready extension and the 60-minute cap.
  - **Attribution under the strict queue.** A queued user line written right after a background result can race a background-triggered turn. Add `--replay-user-messages` (the PR already uses it for steering) so the CLI echoes each user line when it takes it. A `result` then belongs to the most recent replayed line that has no result yet; with none pending, it is a background report.
  - Nested tasks (`owned_by_subagent: true`) count as live too, or the run could close while a subagent's Bash is still running.
- **Spike C2, replay timing (`spikes/replay-race.ts`, `out/C2-replay-race.jsonl`):** a user line ("KIWI") was written at 7 604 ms, the instant a `task_notification` fired. The CLI first ran its own background turn (init 7 637, result "sleep finished" 8 401). Only then did it start KIWI's turn: init at 8 417, **the KIWI replay at 9 124**, result "KIWI" at 9 140. So the replay marks when a line is *taken*, not when it is written, and replay-based attribution is correct even while a background turn is running. Each turn's order is `init → replay → … → result`.
- **Agent calls run in the background by default** in 2.1.337. In Spike D a foreground request still came back as a background launch. Background handling is therefore the normal path for any Agent call, not an edge case.
