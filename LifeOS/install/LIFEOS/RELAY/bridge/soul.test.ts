/** Relay+ (ISC-40): the Telegram system prompt says what the time lines are and that the assistant never writes one. */
import { expect, test } from "bun:test";
import { buildSoul, TIME_LINES_NOTE } from "./session.ts";

test("ISC-40: the Telegram soul carries the time-lines note; the iMessage soul does not", () => {
  for (const history of ["view", "delivered", "none"] as const) {
    expect(buildSoul(history, true)).toContain(TIME_LINES_NOTE);
    expect(buildSoul(history, false)).not.toContain(TIME_LINES_NOTE);
  }
  expect(TIME_LINES_NOTE).toContain("Never write either kind of line yourself");
  expect(TIME_LINES_NOTE).toContain('"[Sent"');
});
