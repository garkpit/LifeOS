/**
 * Relay+ Phase 4: rich LifeOS context (ISC-43–45), against a scratch install root. Names and facts are made up.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cap, contextStamp, CUT_MARK, openSessions, SOURCES, STATIC_MAX_CHARS, stampedFiles, staticBlock, TURN_MEMORY_MAX_CHARS, turnMemory } from "./lifeos-context.ts";
import { runArgs, runFingerprint } from "./run-spec.ts";

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
function install(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "relay-ctx-"));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), body); }
  return root;
}
const BASE = {
  [SOURCES.daIdentity]: "---\nname: Ada\n---\n# DA Identity — Ada\n<!-- note for editors -->\nI am Ada.",
  [SOURCES.principalIdentity]: "# Principal Identity — Sam\nSam lives by the sea.",
  [SOURCES.telos]: "# TELOS\n- **G0**: Move house in 2026\n- **G1**: Run 10 km",
  [SOURCES.projects]: "# Projects\n## Projects Table\n| a | b |\n## Open Sessions to Resume\n- Kiln: glaze test, resume with `claude -r 123`\n## Routing Aliases\n- x → y",
  [SOURCES.principalMemory]: "RULE: tea not coffee ~explicit",
  [SOURCES.daMemory]: "RULE: answer short ~explicit",
  "CLAUDE.md": "# Routing\n@LIFEOS/USER/TELOS/PRINCIPAL_TELOS.md\n@LIFEOS/USER/CONFIG/PREFS.md\nnot @an/import",
  "LIFEOS/USER/CONFIG/PREFS.md": "metric units",
};
const names = { daName: "Ada", principalName: "Sam" };

describe("ISC-43: the static block", () => {
  test("desk settings off: identities, TELOS and open sessions, each once, cleaned, in that order; no memory", () => {
    const block = staticBlock(install(BASE), { deskContext: false, ...names });
    const order = ["### About you (Ada)", "### About Sam", "### Sam's TELOS", "### Open sessions / work in flight"].map((h) => block.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const h of ["### About you", "### About Sam", "### Sam's TELOS", "Open sessions", "I am Ada.", "G1"]) expect(block.split(h).length - 1).toBe(1);
    expect(block).not.toContain("name: Ada");
    expect(block).not.toContain("note for editors");
    expect(block).toContain("- Kiln: glaze test");
    expect(block).not.toContain("Routing Aliases");
    // The PR already puts both memory files in the system prompt (LoadMemory forText); they never appear here.
    expect(block).not.toContain("tea not coffee");
    expect(block).not.toContain("answer short");
  });
  test("desk settings on: CLAUDE.md already carries identity and TELOS, so only open sessions are added", () => {
    const block = staticBlock(install(BASE), { deskContext: true, ...names });
    expect(block).toContain("### Open sessions / work in flight");
    expect(block).not.toContain("I am Ada.");
    expect(block).not.toContain("G0");
  });
  test("desk settings on with no open-sessions section adds nothing at all", () => {
    expect(staticBlock(install({ ...BASE, [SOURCES.projects]: "# Projects\n## Projects Table\n| a |" }), { deskContext: true, ...names })).toBe("");
    expect(openSessions("## Open Sessions to Resume\n")).toBeUndefined();
  });
  test("missing sources are left out, not shown as errors", () => {
    const block = staticBlock(install({ [SOURCES.telos]: "- **G0**: x" }), { deskContext: false, ...names });
    expect(block).toContain("### Sam's TELOS");
    expect(block).not.toContain("About you");
  });
  test("the cap is 60 000 characters, cut at a word, with the marker", () => {
    const block = staticBlock(install({ ...BASE, [SOURCES.principalIdentity]: "word ".repeat(20_000) }), { deskContext: false, ...names });
    expect(block.length).toBeLessThanOrEqual(STATIC_MAX_CHARS);
    expect(block.endsWith(CUT_MARK)).toBe(true);
    expect(cap("short", 100)).toBe("short");
  });
});

describe("ISC-44: memory relevant to each message", () => {
  test("desk settings off: the retriever's block for this message, capped at 6 000 characters", async () => {
    const asked: string[] = [];
    const got = await turnMemory("what tea do I like", { deskContext: false, retrieve: (q) => { asked.push(q); return `## RELEVANT MEMORY\n${"tea ".repeat(3000)}`; } });
    expect(asked).toEqual(["what tea do I like"]);
    expect(got.startsWith("## RELEVANT MEMORY")).toBe(true);
    expect(got.length).toBeLessThanOrEqual(TURN_MEMORY_MAX_CHARS);
    expect(got.endsWith(CUT_MARK)).toBe(true);
  });
  test("desk settings on: nothing (MemoryTurnStart already adds it); nothing found or a failure: nothing", async () => {
    const never = () => { throw new Error("must not be called"); };
    expect(await turnMemory("tea", { deskContext: true, retrieve: never })).toBe("");
    expect(await turnMemory("tea", { deskContext: false, retrieve: () => "  " })).toBe("");
    const logs: string[] = [];
    expect(await turnMemory("tea", { deskContext: false, retrieve: never, log: (e) => logs.push(e) })).toBe("");
    expect(logs).toEqual(["turn_memory_failed"]);
  });
});

describe("ISC-45: a changed context file means a fresh run", () => {
  const args = runArgs({ systemPrompt: "soul", model: "opus", effort: "medium", guardSettings: "{}", allowedTools: "Read" });
  const env = { HOME: "/home/x" };
  test("the stamp covers the sources, CLAUDE.md and its @-imports", () => {
    const files = stampedFiles(install(BASE));
    for (const rel of [...Object.values(SOURCES), "CLAUDE.md", "LIFEOS/USER/CONFIG/PREFS.md"]) expect(files).toContain(rel);
    expect(files).not.toContain("an/import");
  });
  test("rewriting DA_MEMORY.md (or an import) changes the fingerprint; rewriting it unchanged does not", () => {
    const root = install(BASE);
    const before = runFingerprint(args, env, contextStamp(root));
    writeFileSync(join(root, SOURCES.daMemory), BASE[SOURCES.daMemory]);
    expect(runFingerprint(args, env, contextStamp(root))).toBe(before);
    writeFileSync(join(root, SOURCES.daMemory), `${BASE[SOURCES.daMemory]}\nRULE: new rule ~explicit`);
    const afterMemory = runFingerprint(args, env, contextStamp(root));
    expect(afterMemory).not.toBe(before);
    writeFileSync(join(root, "LIFEOS/USER/CONFIG/PREFS.md"), "imperial units");
    expect(runFingerprint(args, env, contextStamp(root))).not.toBe(afterMemory);
  });
  test("a file that disappears changes it too", () => {
    const root = install(BASE);
    const before = contextStamp(root);
    rmSync(join(root, SOURCES.telos));
    expect(contextStamp(root)).not.toBe(before);
  });
});
