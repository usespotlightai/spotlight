import type { OrderedAssistSessions } from '@assist/application/ports/assist-session-waits.port';
import { AssistSessionWaits } from '@assist/application/services/assist-session-waits.service';
import type { QueuedWaitFact } from '@runs/application/ports/queued-waits.port';
import { describe, expect, it } from 'vitest';

const WAIT: QueuedWaitFact = {
  itsTurn: false,
  reason: 'no-pool-matches',
  since: new Date('2026-12-23T10:00:00.000Z'),
  quiet: null,
  image: null,
  until: null,
  harness: null,
};

const JUDGING: OrderedAssistSessions = {
  workspaceId: 'ws_1',
  purpose: 'replays.change-judge',
  keys: ['judging_1'],
};

const reading = (open: readonly string[]) => {
  const asked: unknown[] = [];
  const waits = new AssistSessionWaits(
    {
      unsettledRunsOf: async (sessions) => {
        asked.push(sessions);
        return open;
      },
    },
    {
      waitsOf: async (runs) => {
        asked.push(runs.map((each) => each.value));
        return [WAIT];
      },
    },
  );

  return { waits, asked };
};

describe('AssistSessionWaits', () => {
  it('reads why the sessions’ own runs wait, not the runs they are based on', async () => {
    const { waits, asked } = reading(['run_judge']);

    expect(await waits.waitsOf(JUDGING)).toEqual([WAIT]);
    expect(asked).toEqual([JUDGING, ['run_judge']]);
  });

  it('reads no run when every session has settled', async () => {
    const { waits, asked } = reading([]);

    expect(await waits.waitsOf(JUDGING)).toEqual([]);
    expect(asked).toEqual([JUDGING]);
  });

  it('looks for no session without a key', async () => {
    const { waits, asked } = reading(['run_judge']);

    expect(await waits.waitsOf({ ...JUDGING, keys: [] })).toEqual([]);
    expect(asked).toEqual([]);
  });
});
