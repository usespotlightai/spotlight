import { describe, expect, it } from 'vitest';

import {
  answerWaitOf,
  connectionsOf,
  firstConnection,
  isLive,
  type LiveConnection,
  type LiveConnectionEvent,
  liveConnectionMachine,
  REOPEN_LIMIT_MS,
  REOPEN_MS,
} from '@/lib/live-connection-machine';

const connecting: LiveConnection = {
  state: 'connecting',
  connection: 1,
  backoffMs: 4_000,
};
const open: LiveConnection = { state: 'open', connection: 1 };
const replacing: LiveConnection = {
  state: 'replacing',
  connection: 1,
  next: 2,
};
const waiting: LiveConnection = { state: 'waiting', delayMs: 4_000 };
const promoted: LiveConnection = { state: 'promoted', connection: 2 };

const ready = (connection: number): LiveConnectionEvent => ({
  type: 'ready',
  connection,
});
const lost = (connection: number): LiveConnectionEvent => ({
  type: 'lost',
  connection,
});
const unanswered = (connection: number): LiveConnectionEvent => ({
  type: 'unanswered',
  connection,
});
const replace: LiveConnectionEvent = { type: 'replace', connection: 3 };
const reopen: LiveConnectionEvent = { type: 'reopen', connection: 3 };

describe('liveConnectionMachine', () => {
  it('starts by connecting with the shortest back-off', () => {
    expect(firstConnection(1)).toEqual({
      state: 'connecting',
      connection: 1,
      backoffMs: REOPEN_MS,
    });
  });

  it.each<[string, LiveConnection, LiveConnectionEvent, LiveConnection]>([
    ['connecting', connecting, ready(1), open],
    ['connecting', connecting, replace, { ...connecting, connection: 3 }],
    ['promoted', promoted, replace, { state: 'promoted', connection: 3 }],
    ['replacing', replacing, replace, { ...replacing, next: 3 }],
    ['connecting', connecting, lost(1), waiting],
    ['connecting', connecting, unanswered(1), waiting],
    ['open', open, replace, { state: 'replacing', connection: 1, next: 3 }],
    ['open', open, lost(1), { state: 'waiting', delayMs: REOPEN_MS }],
    ['replacing', replacing, ready(2), { state: 'open', connection: 2 }],
    ['replacing', replacing, lost(2), open],
    ['replacing', replacing, unanswered(2), open],
    ['replacing', replacing, lost(1), promoted],
    ['promoted', promoted, ready(2), { state: 'open', connection: 2 }],
    ['promoted', promoted, lost(2), { state: 'waiting', delayMs: REOPEN_MS }],
    [
      'promoted',
      promoted,
      unanswered(2),
      { state: 'waiting', delayMs: REOPEN_MS },
    ],
    [
      'waiting',
      waiting,
      reopen,
      { state: 'connecting', connection: 3, backoffMs: 8_000 },
    ],
  ])('moves from %s on %j', (_name, from, event, to) => {
    expect(liveConnectionMachine(from, event)).toEqual(to);
  });

  it('never waits longer than the limit', () => {
    expect(
      liveConnectionMachine(
        { state: 'waiting', delayMs: REOPEN_LIMIT_MS },
        reopen,
      ),
    ).toEqual({
      state: 'connecting',
      connection: 3,
      backoffMs: REOPEN_LIMIT_MS,
    });
  });

  it.each<[string, LiveConnection, LiveConnectionEvent]>([
    ['connecting', connecting, reopen],
    ['connecting', connecting, ready(9)],
    ['connecting', connecting, lost(9)],
    ['promoted', promoted, reopen],
    ['promoted', promoted, ready(1)],
    ['promoted', promoted, lost(1)],
    ['open', open, unanswered(1)],
    ['replacing', replacing, unanswered(1)],
    ['waiting', waiting, unanswered(1)],
    ['open', open, ready(1)],
    ['open', open, reopen],
    ['open', open, lost(9)],
    ['replacing', replacing, reopen],
    ['replacing', replacing, ready(1)],
    ['replacing', replacing, lost(9)],
    ['waiting', waiting, replace],
    ['waiting', waiting, ready(1)],
    ['waiting', waiting, lost(1)],
  ])('refuses in %s the event %j', (_name, from, event) => {
    expect(liveConnectionMachine(from, event)).toBe(from);
  });

  it('waits for an answer as long as the back-off, and never less than the shortest wait', () => {
    expect(answerWaitOf(connecting, 5_000)).toBe(5_000);
    expect(answerWaitOf({ ...connecting, backoffMs: 16_000 }, 5_000)).toBe(
      16_000,
    );
    expect(answerWaitOf(replacing, 5_000)).toBe(5_000);
  });

  it('names the connections each state holds open', () => {
    expect(connectionsOf(connecting)).toEqual([1]);
    expect(connectionsOf(open)).toEqual([1]);
    expect(connectionsOf(replacing)).toEqual([1, 2]);
    expect(connectionsOf(promoted)).toEqual([2]);
    expect(connectionsOf(waiting)).toEqual([]);
  });

  it('is live only with a connection that answered', () => {
    expect(
      [connecting, promoted, open, replacing, waiting].map(isLive),
    ).toEqual([false, false, true, true, false]);
  });
});
