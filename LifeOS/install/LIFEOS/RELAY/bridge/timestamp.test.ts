/**
 * Relay+ Phase 3: the time lines (ISC-37–39). The first block is Relayer's timestamp tests (garkpit/Relayer,
 * packages/core/src/timestamp.test.ts, MIT), ported as they are minus the two that test Relayer's own session store
 * and config schema; the Relay+ block covers TimeLog and the stamping the bridge does with it.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeGap, describeMoment, describeMomentShort, replyLineWith, replyStampLine, splitReplyStamp, splitStamp, stampInboundWith, stampLine, stampMessage, stampReply, TimeLog } from './timestamp.ts';
const at = (iso: string) => new Date(iso);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('the time put on every message', () => {
  test('a gap is said in words, to its two largest parts', () => {
    expect(describeGap(0)).toBe('less than a second');
    expect(describeGap(400)).toBe('less than a second');
    expect(describeGap(SECOND)).toBe('1 second');
    expect(describeGap(20 * SECOND)).toBe('20 seconds');
    expect(describeGap(20 * MINUTE)).toBe('20 minutes');
    expect(describeGap(20 * MINUTE + 5 * SECOND)).toBe('20 minutes 5 seconds');
    expect(describeGap(3 * HOUR + 12 * MINUTE + 40 * SECOND)).toBe('3 hours 12 minutes');
    expect(describeGap(2 * DAY + 5 * MINUTE)).toBe('2 days');
    expect(describeGap(DAY + HOUR)).toBe('1 day 1 hour');
    expect(describeGap(20 * 365 * DAY + 40 * DAY)).toBe('20 years 40 days');
    expect(describeGap(-5 * MINUTE)).toBe('less than a second');
  });

  test('a moment is written in full in the zone asked for, summer and winter', () => {
    expect(describeMoment(at('2026-12-03T07:41:20Z'), 'Europe/London')).toBe('Thursday 3 December 2026 at 07:41:20 (UTC+00:00, Europe/London)');
    expect(describeMoment(at('2026-07-03T07:41:20Z'), 'Europe/London')).toBe('Friday 3 July 2026 at 08:41:20 (UTC+01:00, Europe/London)');
    expect(describeMoment(at('2026-12-03T12:00:00Z'), 'America/New_York')).toBe('Thursday 3 December 2026 at 07:00:00 (UTC-05:00, America/New_York)');
    expect(describeMoment(at('2026-12-03T23:30:00Z'), 'Asia/Tokyo')).toBe('Friday 4 December 2026 at 08:30:00 (UTC+09:00, Asia/Tokyo)');
  });

  test('the line says when it was sent and how long after the previous message', () => {
    const base = { sentAt: at('2026-12-03T07:41:20Z'), receivedAt: at('2026-12-03T07:41:21Z'), timeZone: 'Europe/London' };
    expect(stampLine({ ...base, previousAt: null })).toBe('[Sent Thursday 3 December 2026 at 07:41:20 (UTC+00:00, Europe/London). No earlier message from this person is on record here.]');
    expect(stampLine({ ...base, previousAt: at('2026-12-03T07:41:00Z') })).toBe('[Sent Thursday 3 December 2026 at 07:41:20 (UTC+00:00, Europe/London). Their previous message here was sent 20 seconds earlier.]');
    expect(stampLine({ ...base, previousAt: at('2026-12-03T07:21:20Z') })).toContain('was sent 20 minutes earlier.');
    expect(stampLine({ ...base, previousAt: at('2006-12-08T07:41:20Z') })).toContain('was sent 20 years earlier.');
  });

  test('a message held up on the way says so; one that arrives promptly does not', () => {
    const base = { sentAt: at('2026-12-03T07:00:00Z'), previousAt: null, timeZone: 'Europe/London' };
    expect(stampLine({ ...base, receivedAt: at('2026-12-03T07:00:59Z') })).not.toContain('delayed');
    expect(stampLine({ ...base, receivedAt: at('2026-12-03T07:14:00Z') })).toEndWith('It was delayed on the way and arrived 14 minutes after it was sent.]');
  });

  test('a previous message with a later time than this one (clocks disagree) is left out, not shown as a negative gap', () => {
    const line = stampLine({ sentAt: at('2026-12-03T07:00:00Z'), previousAt: at('2026-12-03T07:00:05Z'), receivedAt: at('2026-12-03T07:00:00Z'), timeZone: 'UTC' });
    expect(line).toBe('[Sent Thursday 3 December 2026 at 07:00:00 (UTC+00:00, UTC).]');
  });

  test('what the person wrote is kept exactly, and the line can be taken off again', () => {
    const wrote = '  [Sent by me]\n\nline two ]\n';
    const stamped = stampMessage(wrote, { sentAt: at('2026-12-03T07:00:00Z'), previousAt: null, receivedAt: at('2026-12-03T07:00:00Z'), timeZone: 'UTC' });
    expect(stamped.endsWith(`\n\n${wrote}`)).toBe(true);
    expect(splitStamp(stamped)).toEqual({ stamp: '[Sent Thursday 3 December 2026 at 07:00:00 (UTC+00:00, UTC). No earlier message from this person is on record here.]', text: wrote });
    expect(splitStamp('no stamp here')).toEqual({ stamp: null, text: 'no stamp here' });
  });


  test('the line also says how long the person took to answer the last reply, when one is on record', () => {
    const base = { sentAt: at('2026-12-03T07:41:20Z'), previousAt: at('2026-12-03T07:41:00Z'), receivedAt: at('2026-12-03T07:41:21Z'), timeZone: 'Europe/London' };
    expect(stampLine({ ...base, lastReplyAt: at('2026-12-03T07:41:08Z') })).toEndWith('Their previous message here was sent 20 seconds earlier. Your last reply here was sent 12 seconds before this message.]');
    expect(stampLine({ ...base, lastReplyAt: null })).not.toContain('Your last reply');
    // A reply timed after this message (they wrote again before the answer went out) is left out.
    expect(stampLine({ ...base, lastReplyAt: at('2026-12-03T07:41:30Z') })).not.toContain('Your last reply');
  });

  test('a reply goes out under a short line saying when it was sent, and the line can be taken off again', () => {
    expect(describeMomentShort(at('2026-12-03T07:41:29Z'), 'Europe/London')).toBe('Thu 3 Dec 2026, 07:41:29 (UTC+00:00)');
    expect(describeMomentShort(at('2026-07-03T07:41:29Z'), 'Europe/London')).toBe('Fri 3 Jul 2026, 08:41:29 (UTC+01:00)');
    expect(describeMomentShort(at('2026-09-30T23:30:00Z'), 'Asia/Tokyo')).toBe('Thu 1 Oct 2026, 08:30:00 (UTC+09:00)');
    expect(replyStampLine(at('2026-12-03T07:41:29Z'), 'Europe/London')).toBe('[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]');
    const wrote = '[not a time]\n\nSecond paragraph.\n';
    const stamped = stampReply(wrote, at('2026-12-03T07:41:29Z'), 'Europe/London');
    expect(stamped).toBe(`[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]\n\n${wrote}`);
    expect(splitReplyStamp(stamped)).toEqual({ stamp: '[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]', text: wrote });
    expect(splitReplyStamp(wrote)).toEqual({ stamp: null, text: wrote });
    // Every month's short name is recognised when the line is taken off.
    for (let month = 0; month < 12; month++) expect(splitReplyStamp(stampReply('x', new Date(Date.UTC(2026, month, 15, 12)), 'UTC')).text).toBe('x');
  });


});

describe('Relay+: the times survive a restart, and the bridge stamps with them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-times-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const tz = 'Europe/London';

  test('ISC-39: a restart between two messages keeps the gap and the last reply', () => {
    const path = join(dir, 'times.json');
    const before = new TimeLog(path);
    expect(stampInboundWith(before, '777', 'hello', at('2026-12-03T07:00:00Z'), at('2026-12-03T07:00:01Z'), true, tz)).toContain('No earlier message from this person is on record here.');
    expect(replyLineWith(before, '777', at('2026-12-03T07:00:09Z'), true, tz)).toBe('[Thu 3 Dec 2026, 07:00:09 (UTC+00:00)]');
    expect(statSync(path).mode & 0o777).toBe(0o600);
    // The bridge restarts: a new TimeLog reads the same file.
    const after = new TimeLog(path);
    const line = stampInboundWith(after, '777', 'again', at('2026-12-03T07:20:00Z'), at('2026-12-03T07:20:01Z'), true, tz);
    expect(line).toContain('Their previous message here was sent 20 minutes earlier.');
    expect(line).toContain('Your last reply here was sent 19 minutes 51 seconds before this message.');
    expect(line.endsWith('\n\nagain')).toBe(true);
  });

  test('ISC-37: lines off leaves the text as it is, but the times are still kept for when they are turned back on', () => {
    const log = new TimeLog(join(dir, 'off.json'));
    expect(stampInboundWith(log, 'a', 'plain', at('2026-12-03T08:00:00Z'), at('2026-12-03T08:00:00Z'), false, tz)).toBe('plain');
    expect(replyLineWith(log, 'a', at('2026-12-03T08:00:05Z'), false, tz)).toBeUndefined();
    expect(stampInboundWith(log, 'a', 'on again', at('2026-12-03T08:10:00Z'), at('2026-12-03T08:10:00Z'), true, tz)).toContain('was sent 10 minutes earlier. Your last reply here was sent 9 minutes 55 seconds before this message.');
  });

  test('ISC-37: a text held up on the way says by how much', () => {
    const log = new TimeLog(join(dir, 'late.json'));
    expect(stampInboundWith(log, 'b', 'late one', at('2026-12-03T09:00:00Z'), at('2026-12-03T09:02:30Z'), true, tz)).toContain('It was delayed on the way and arrived 2 minutes 30 seconds after it was sent.');
  });

  test('a broken or missing times file reads as no history, never as an error', () => {
    const log = new TimeLog(join(dir, 'missing', 'nope.json'));
    expect(log.get('x')).toEqual({ lastMessageAt: null, lastReplyAt: null });
  });
});
