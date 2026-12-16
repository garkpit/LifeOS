import { expect, test } from "bun:test";
import { join } from "node:path";

// askda-round.ts loads session.ts against a scratch root, which fixes its state folder for the whole process, so it
// runs in a process of its own (as confirm.test.ts does for the held-action round).

test("Relay+ on v10: askDA's warm path keeps every v10 step (askda-round.ts, own process)", () => {
  const r = Bun.spawnSync(["bun", "test", `./${join("testing", "askda-round.ts")}`], { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", timeout: 120_000 });
  const out = `${r.stdout.toString()}${r.stderr.toString()}`;
  if (r.exitCode !== 0) console.error(out.split("\n").filter((l) => !l.startsWith('{"ts"')).join("\n"));
  expect(r.exitCode).toBe(0);
  expect(out).toMatch(/\b10 pass\b/);
}, 130_000);
