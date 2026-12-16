/**
 * lifeos-context.ts — Relay+ Phase 4: rich LifeOS context for a text run (ISC-43–45).
 *
 * What a run already has decides what this adds, so nothing appears twice:
 *  - The PR puts both hot-layer memory files in the system prompt (LoadMemory forText), in every mode. Never here.
 *  - Desk settings on (the default): the run loads CLAUDE.md, whose @-imports carry the DA identity, the principal
 *    identity, the TELOS summary and the project routing, and the MemoryTurnStart hook adds memory relevant to each
 *    message. This adds only the open-sessions part of PROJECTS.md, when the file has one.
 *  - Desk settings off: none of that loads, so the static block carries the identities and TELOS as well, and each
 *    message gets its relevant memory from the same BM25 retriever the hook uses (LIFEOS/TOOLS/MemoryRetriever.ts).
 *
 * A run reads all of this once, when it starts. contextStamp() hashes every file it read, and the stamp is part of
 * the run fingerprint, so a changed file means the next message starts a fresh run on the same session (ISC-45).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const STATIC_MAX_CHARS = 60_000;
export const TURN_MEMORY_MAX_CHARS = 6_000;
export const CUT_MARK = "\n\n…[LifeOS context cut to fit; Read the source files if you need more]";

/** Paths under the install root (~/.claude). */
export const SOURCES = {
  daIdentity: "LIFEOS/USER/DIGITAL_ASSISTANT/DA_IDENTITY.md",
  principalIdentity: "LIFEOS/USER/PRINCIPAL/PRINCIPAL_IDENTITY.md",
  telos: "LIFEOS/USER/TELOS/PRINCIPAL_TELOS.md",
  projects: "LIFEOS/USER/PROJECTS.md",
  principalMemory: "LIFEOS/USER/PRINCIPAL/PRINCIPAL_MEMORY.md",
  daMemory: "LIFEOS/USER/DIGITAL_ASSISTANT/DA_MEMORY.md",
} as const;

const read = (root: string, rel: string): string | undefined => { try { return readFileSync(join(root, rel), "utf8"); } catch { return undefined; } };

/** A source as it goes in the prompt: no frontmatter, no HTML comments, trimmed. */
export function clean(text: string): string {
  return text.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/<!--[\s\S]*?-->/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** The open-sessions part of PROJECTS.md (heading to the next ## heading), or undefined when it has none. */
export function openSessions(projects: string | undefined): string | undefined {
  const m = projects?.match(/^##\s+Open Sessions to Resume[^\n]*\n[\s\S]*?(?=^##\s|(?![\s\S]))/m);
  const body = m?.[0].trim();
  return body && body.split("\n").length > 1 ? body : undefined;
}

export function cap(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - CUT_MARK.length).replace(/\s+\S*$/, "")}${CUT_MARK}`;
}

/** The block added to the system prompt when a run starts; empty when the run already has everything. `alreadyLoaded`
 *  names files the run's system prompt carries anyway (v10 StartupContext.startupPrompt loads the identity files a
 *  CLAUDE.md does not @-import), so they are never added twice. */
export function staticBlock(root: string, opts: { deskContext: boolean; daName?: string; principalName?: string; alreadyLoaded?: (rel: string) => boolean }): string {
  const da = opts.daName ?? "the assistant";
  const principal = opts.principalName ?? "the principal";
  const sections: string[] = [];
  const add = (title: string, rel: string) => {
    if (opts.alreadyLoaded?.(rel)) return;
    const body = read(root, rel);
    if (body?.trim()) sections.push(`### ${title}\n${clean(body)}`);
  };
  if (!opts.deskContext) {
    add(`About you (${da})`, SOURCES.daIdentity);
    add(`About ${principal}`, SOURCES.principalIdentity);
    add(`${principal}'s TELOS`, SOURCES.telos);
  }
  const open = openSessions(read(root, SOURCES.projects));
  if (open) sections.push(`### Open sessions / work in flight\n${clean(open.replace(/^##[^\n]*\n/, ""))}`);
  if (sections.length === 0) return "";
  return cap(["## LifeOS context (read when this run started; do not narrate this header)", ...sections].join("\n\n"), STATIC_MAX_CHARS);
}

export type Retrieve = (query: string) => string | Promise<string>;

/** BM25 over KNOWLEDGE and the two memory files, as MemoryTurnStart runs it (a stale index is served, never rebuilt
 *  on the hot path). Loaded on first use, from the install this bridge sits in. */
const defaultRetrieve: Retrieve = async (query) => {
  const { getRelevantContext } = await import("../../TOOLS/MemoryRetriever.ts");
  return getRelevantContext(query, { allowStaleIndex: true }).markdownBlock ?? "";
};

/** Memory relevant to one message, for the turn; empty with desk settings on (the hook already adds it). */
export async function turnMemory(query: string, opts: { deskContext: boolean; retrieve?: Retrieve; log?: (event: string, data?: Record<string, unknown>) => void }): Promise<string> {
  if (opts.deskContext || !query.trim()) return "";
  try {
    const block = (await (opts.retrieve ?? defaultRetrieve)(query)).trim();
    return block ? cap(block, TURN_MEMORY_MAX_CHARS) : "";
  } catch (error) {
    opts.log?.("turn_memory_failed", { error: String(error).slice(0, 120) });
    return "";
  }
}

/** Files a run reads when it starts: the sources above, CLAUDE.md, and everything CLAUDE.md @-imports. */
export function stampedFiles(root: string): string[] {
  const imports = (read(root, "CLAUDE.md") ?? "").split("\n").filter((l) => /^@\S/.test(l)).map((l) => l.slice(1).trim());
  return [...new Set([...Object.values(SOURCES), "CLAUDE.md", ...imports])].sort();
}

/** A hash of what those files say now. Contents, not times, so a sync that rewrites a file unchanged is no change. */
export function contextStamp(root: string): string {
  const h = createHash("sha256");
  for (const rel of stampedFiles(root)) h.update(rel).update("\0").update(read(root, rel) ?? "\u0000missing").update("\0");
  return h.digest("hex").slice(0, 16);
}
