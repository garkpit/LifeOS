/**
 * Relay+ (ISC-29): the phone settings file is the bridge's own. A texting session may not write it by any route; the
 * principal changes it only through the bridge's /settings menu. Paths and ids here are made up.
 */
import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide, DEFAULT_CONFIG, type GuardConfig } from "./texting-guard-core.ts";

const STATE = join(tmpdir(), "someone", ".claude", "LIFEOS", "USER", "RELAY", "state");
const cfg: GuardConfig = { ...DEFAULT_CONFIG, ownChannels: { numbers: ["tg:1002003004"], emails: [], discordUserIds: [] }, stateDir: STATE };
const unlocked = { unlockedUntil: new Date(Date.now() + 3_600_000).toISOString() };
const run = (toolName: string, toolInput: Record<string, unknown>, cwd?: string) =>
  decide({ toolName, toolInput, auth: unlocked, cfg, now: Date.now(), tapConfigured: false, ...(cwd ? { cwd } : {}) });

describe("ISC-29: chat-settings.json is locked against a texting session", () => {
  test("Write and Edit of the file are denied as sensitive", () => {
    for (const r of [
      run("Write", { file_path: `${STATE}/chat-settings.json`, content: "{\"model\":\"haiku\"}" }),
      run("Edit", { file_path: `${STATE}/chat-settings.json`, old_string: "opus", new_string: "haiku" }),
    ]) { expect(r.allow).toBe(false); expect(r.kind).toBe("SENSITIVE"); }
  });
  test("a Bash edit is denied, by full path or by bare name from inside the state folder", () => {
    for (const r of [
      run("Bash", { command: `echo '{"model":"haiku"}' > ${STATE}/chat-settings.json` }),
      run("Bash", { command: "sed -i '' 's/opus/haiku/' chat-settings.json" }, STATE),
      run("Bash", { command: "cp /tmp/x.json ./chat-settings.json" }, "/tmp"),
    ]) { expect(r.allow).toBe(false); expect(r.kind).toBe("SENSITIVE"); }
  });
});
