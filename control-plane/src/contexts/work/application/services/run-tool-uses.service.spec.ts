import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { RunToolUseReaderPort } from '@work/application/ports/run-tool-use-reader.port';
import { RunToolUses } from '@work/application/services/run-tool-uses.service';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-01T12:00:00.000Z');

const DAY_MS = 24 * 60 * 60 * 1000;

const CLOCK: ClockPort = {
  now: () => NOW,
  sleep: async () => undefined,
};

describe('the tools of task runs', () => {
  it('names the configured tools each run used, and none known for a run ordered before tool uses are kept', async () => {
    const reader: RunToolUseReaderPort = {
      of: async () => [
        {
          runId: 'run_new',
          orderedAt: new Date(NOW.getTime() - DAY_MS),
          tools: ['checks', 'pull-request'],
          used: ['pull-request'],
        },
        {
          runId: 'run_old',
          orderedAt: new Date(NOW.getTime() - 8 * DAY_MS),
          tools: ['checks'],
          used: [],
        },
      ],
    };

    expect(
      await new RunToolUses(reader, CLOCK).of(['run_new', 'run_old']),
    ).toEqual([
      {
        runId: 'run_new',
        tools: ['checks', 'pull-request'],
        used: ['pull-request'],
      },
      { runId: 'run_old', tools: ['checks'], used: null },
    ]);
  });

  it('reads nothing for no runs', async () => {
    const reader: RunToolUseReaderPort = {
      of: async () => {
        throw new Error('read no runs');
      },
    };

    expect(await new RunToolUses(reader, CLOCK).of([])).toEqual([]);
  });
});
