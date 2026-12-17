/**
 * run-spec.ts — the argv and environment of a Relay+ warm run (ISC-11), as pure functions so they can be tested
 * without loading the bridge. session.ts supplies the guard registration, tool list, state folder and thread key.
 */
import { createHash } from "node:crypto";

/** The desk's rules that hold a text back. Its "allow" rules are never carried: leaving them out only makes a text ask more. */
export interface DeskRules { deny: string[]; ask: string[]; autoMode?: Record<string, unknown> }
export type DeskHooks = { on: true } | { on: false; rules: DeskRules };

export interface RunArgsInput {
  systemPrompt: string;
  model?: string;
  /** Relay+ (ISC-32): passed on every run; the phone setting, Opus at medium by default. */
  effort?: string;
  /**
   * Relay+ (Spike E): with desk hooks off no user settings load (--setting-sources ""), so their hooks do not run;
   * the desk's rules (never, ask first, and the auto-mode judge's own list) are carried into the bridge's own
   * --settings so a text loses none of them. The guard rides in --settings either way.
   */
  deskHooks?: DeskHooks;
  /** The texting guard's registration (session.ts GUARD_SETTINGS); always passed, never left to harness settings. */
  guardSettings: string;
  allowedTools: string;
  /** The MCP document (session.ts textMcpConfig: no servers, or only Tex F53's reply tool). No servers when absent. */
  mcpConfig?: string;
  /** session.ts passes "auto", so a text turn never runs with the auto-mode judge off. */
  permissionMode?: string;
}

/**
 * The text session's argv plus stream-json input held open across turns, partial messages for live replies, and
 * replays so each result is matched to the text that asked for it (engine.ts). Guard, MCP lockout, tool list and
 * permission mode are the ones session.ts textSession gives a cold run. The session flag (--session-id or --resume)
 * is added by the caller.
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
    "--settings", input.deskHooks?.on === false ? withDeskRules(input.guardSettings, input.deskHooks.rules) : input.guardSettings,
    // No MCP servers in a text session (the guard cannot see inside them). The CLI wants a full document, not "{}".
    "--strict-mcp-config", "--mcp-config", input.mcpConfig ?? JSON.stringify({ mcpServers: {} }),
    "--allowedTools", input.allowedTools,
    ...(input.permissionMode ? ["--permission-mode", input.permissionMode] : []),
    "--append-system-prompt", input.systemPrompt,
  ];
}

/** The bridge's guard registration with the desk's rules added (desk hooks off). */
export function withDeskRules(guardSettings: string, rules: DeskRules): string {
  const s = JSON.parse(guardSettings) as Record<string, unknown> & { permissions?: { deny?: string[]; ask?: string[] } };
  const both = (mine: string[] | undefined, desk: string[]) => [...new Set([...(mine ?? []), ...desk])];
  return JSON.stringify({ ...s,
    permissions: { ...s.permissions, deny: both(s.permissions?.deny, rules.deny), ask: both(s.permissions?.ask, rules.ask) },
    ...(rules.autoMode ? { autoMode: rules.autoMode } : {}) });
}

/**
 * The rules in the desk's settings.json, or undefined when they cannot be read with certainty (no file, broken JSON,
 * a list that is not a list of strings). The caller then leaves desk hooks on, so a text never runs without them.
 */
export function readDeskRules(settingsJson: string | undefined): DeskRules | undefined {
  try {
    const s = JSON.parse(settingsJson ?? "") as { permissions?: { deny?: unknown; ask?: unknown }; autoMode?: unknown };
    const list = (v: unknown): string[] | undefined => v === undefined ? [] : Array.isArray(v) && v.every((x) => typeof x === "string") ? v as string[] : undefined;
    const deny = list(s.permissions?.deny), ask = list(s.permissions?.ask);
    if (!s.permissions || !deny || !ask) return undefined;
    if (s.autoMode !== undefined && (typeof s.autoMode !== "object" || s.autoMode === null || Array.isArray(s.autoMode))) return undefined;
    return { deny, ask, ...(s.autoMode ? { autoMode: s.autoMode as Record<string, unknown> } : {}) };
  } catch { return undefined; }
}

export interface RunEnvInput {
  sender: string; threadKey: string; stateDir: string; pushTopic?: string;
  /** Relay F54 ISC-1372: an app turn's call id (already checked by session.ts). It arms the guard's app lane for this
   *  process only, so such a run is never shared with a text turn (it is opened under its own key and closed after). */
  appCall?: string;
}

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
  // Relay F54 ISC-1372: the lane belongs to this turn's process, so it cannot lapse mid-turn or leak into a text turn.
  delete env.LIFEOS_TEXTING_LANE; delete env.LIFEOS_TEXTING_CALL;
  if (input.appCall) { env.LIFEOS_TEXTING_LANE = "app"; env.LIFEOS_TEXTING_CALL = input.appCall; }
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
 * (session.ts policyFingerprint); fresh context reaches the next run opened after keep-ready. The security rules sit
 * inside the prompt, so they are hashed on their own (`security`): a changed rule always closes the run. The session
 * flag (--session-id / --resume) is not part of what shapes the process and is left out.
 */
export function runFingerprint(args: string[], env: Record<string, string | undefined>, contextStamp = "", security = ""): string {
  const i = args.indexOf("--append-system-prompt");
  const withoutPrompt = i >= 0 ? [...args.slice(0, i + 1), "<prompt>", ...args.slice(i + 2)] : args;
  const stable = withoutPrompt.filter((a, n, all) => !SESSION_FLAGS.has(a) && !SESSION_FLAGS.has(all[n - 1] ?? ""));
  // Relay+ (ISC-45): lifeos-context.ts contextStamp, so a changed identity, TELOS or memory file means a fresh run.
  return createHash("sha256").update(JSON.stringify(stable)).update(JSON.stringify(runEnvFacts(env))).update(contextStamp).update("\0").update(security).digest("hex").slice(0, 16);
}
const SESSION_FLAGS = new Set(["--session-id", "--resume"]);

/** A `--resume` of a session the CLI no longer has fails with this on stderr (ISC-15). */
export function isLostSession(stderr: string): boolean { return /No conversation found/i.test(stderr); }
