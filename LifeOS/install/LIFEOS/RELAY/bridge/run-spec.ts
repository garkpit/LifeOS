/**
 * run-spec.ts — the argv and environment of a Relay+ warm run (ISC-11), as pure functions so they can be tested
 * without loading the bridge. session.ts supplies the guard registration, tool list, state folder and thread key.
 */
import { createHash } from "node:crypto";

export interface RunArgsInput {
  systemPrompt: string;
  model?: string;
  /** Relay+ (ISC-32): passed on every run; the phone setting, Opus at medium by default. */
  effort?: string;
  /**
   * Relay+ (Spike E): with desk hooks off no user settings load (--setting-sources ""), so their hooks do not run;
   * the desk's permissions.deny rules are carried into the bridge's own --settings so a text loses none of them.
   * The guard rides in --settings either way.
   */
  deskHooks?: { on: true } | { on: false; deny: string[] };
  /** The texting guard's registration (session.ts GUARD_SETTINGS); always passed, never left to harness settings. */
  guardSettings: string;
  allowedTools: string;
}

/**
 * The PR's argv plus stream-json input held open across turns, partial messages for live replies, and replays so
 * each result is matched to the text that asked for it (engine.ts). Guard, MCP lockout and tool list are unchanged.
 * The session flag (--session-id or --resume) is added by the caller.
 */
export function runArgs(input: RunArgsInput): string[] {
  return [
    "--print",
    ...(input.model ? ["--model", input.model] : []),
    ...(input.effort ? ["--effort", input.effort] : []),
    "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--include-partial-messages", "--replay-user-messages",
    "--system-prompt-snapshot", "off",
    "--setting-sources", input.deskHooks?.on === false ? "" : "user",
    // The texting guard, registered by the bridge and never by harness settings.
    "--settings", input.deskHooks?.on === false ? withDeny(input.guardSettings, input.deskHooks.deny) : input.guardSettings,
    // No MCP servers in a text session (the guard cannot see inside them). The CLI wants a full document, not "{}".
    "--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: {} }),
    "--allowedTools", input.allowedTools,
    "--append-system-prompt", input.systemPrompt,
  ];
}

/** The bridge's guard registration with the desk's deny rules added (desk hooks off). */
export function withDeny(guardSettings: string, deny: string[]): string {
  if (!deny.length) return guardSettings;
  const s = JSON.parse(guardSettings) as Record<string, unknown> & { permissions?: { deny?: string[] } };
  return JSON.stringify({ ...s, permissions: { ...s.permissions, deny: [...new Set([...(s.permissions?.deny ?? []), ...deny])] } });
}

export interface RunEnvInput { sender: string; threadKey: string; stateDir: string; pushTopic?: string }

/** The environment a run starts with: the bridge's own, scrubbed and armed for the guard. */
export function runEnv(base: Record<string, string | undefined>, input: RunEnvInput): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base };
  // Billing + nesting contract (Inference.ts): subscription only, no nested-session guard trip.
  delete env.CLAUDECODE;
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.ANTHROPIC_BASE_URL;
  env.LIFEOS_NOTIFICATION_CHANNEL = "headless";
  // Expose built-in schemas eagerly. Discovery is not execution permission:
  // every call still passes through TextingGuard, with MCP servers disabled.
  // Installed CLI maps auto:100 to its standard (non-deferred) tool mode.
  env.ENABLE_TOOL_SEARCH = "auto:100";
  // Arms hooks/TextingGuard.hook.ts for this process tree (subagents inherit it).
  env.LIFEOS_TEXTING_SESSION = input.sender;
  // The memory reviewer counts turns per thread, so a session reset never strands them (Tex ISA F17).
  env.LIFEOS_TEXTING_THREAD = input.threadKey;
  env.LIFEOS_TEXTING_STATE = input.stateDir;
  // The guard this session runs is the --relay one in GUARD_SETTINGS; any other copy of the hook stands down.
  env.LIFEOS_TEXTING_GUARD_OWNED = "1";
  env.LIFEOS_TEXTING_PUSH_TOPIC = input.pushTopic;
  return env;
}

/** The part of a run's environment that changes what it may do; a change starts a new run (part of the fingerprint). */
export function runEnvFacts(env: Record<string, string | undefined>): [string, string | undefined][] {
  return Object.entries(env).filter(([k]) => k.startsWith("LIFEOS_TEXTING_") || k === "LIFEOS_NOTIFICATION_CHANNEL" || k === "ENABLE_TOOL_SEARCH").sort(([a], [b]) => a.localeCompare(b));
}

/**
 * What an open run was started with that a new text must match, or the run is replaced (ISC-17): model, guard
 * registration, tool list, MCP lockout and the guard's environment. The appended system prompt is left out: it carries
 * the one-pager and memory, which are rebuilt between texts, so hashing it respawned a warm run cold mid-conversation
 * (a test Mac, 2026-12-05 08:16). A policy change (soul, tools, guard source) already moves the conversation to a new run key
 * (session.ts policyFingerprint); fresh context reaches the next run opened after keep-ready.
 */
export function runFingerprint(args: string[], env: Record<string, string | undefined>, contextStamp = ""): string {
  const i = args.indexOf("--append-system-prompt");
  const stable = i >= 0 ? [...args.slice(0, i + 1), "<prompt>", ...args.slice(i + 2)] : args;
  // Relay+ (ISC-45): lifeos-context.ts contextStamp, so a changed identity, TELOS or memory file means a fresh run.
  return createHash("sha256").update(JSON.stringify(stable)).update(JSON.stringify(runEnvFacts(env))).update(contextStamp).digest("hex").slice(0, 16);
}

/** A `--resume` of a session the CLI no longer has fails with this on stderr (ISC-15). */
export function isLostSession(stderr: string): boolean { return /No conversation found/i.test(stderr); }
