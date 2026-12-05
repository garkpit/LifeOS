/**
 * ISC-18 runner. The confirm round (confirm-round.ts) loads session.ts against a scratch root, and bun test shares
 * loaded modules between the files of one run, where telegram.test.ts has already loaded session.ts against the live
 * root. So the round runs in a process of its own; it refuses to start if session.ts did not land on its scratch root.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";

test("ISC-18: ✅ and ❌ on a held action in a warm run (confirm-round.ts, own process)", () => {
  const r = Bun.spawnSync(["bun", "test", `./${join("testing", "confirm-round.ts")}`], { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" });
  const out = `${r.stdout.toString()}${r.stderr.toString()}`;
  if (r.exitCode !== 0) console.error(out.split("\n").filter((l) => !l.startsWith('{"ts"')).join("\n"));
  expect(r.exitCode).toBe(0);
  expect(out).toMatch(/\b2 pass\b/);
  expect(out).toMatch(/\b0 fail\b/);
}, 120_000);
