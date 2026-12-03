import type { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import { signalCodeOf } from '@maintenance/domain/services/pattern-signal';
import { PatternSignalRuns } from '@maintenance/infrastructure/acl/pattern-signals.adapter';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const runs = [
  { runId: 'run_1', taskId: 'task_1' },
  { runId: 'run_2', taskId: 'task_2' },
  { runId: 'run_3', taskId: 'task_3' },
];

describe('pattern signals for the replays', () => {
  it('reads the code back as the signal, and answers shown, clear or unread for every run', async () => {
    const asked: unknown[] = [];
    const adapter = new PatternSignalRuns(
      partial<PatternSignals>({
        scored: async (read: { signal: unknown }) => {
          asked.push(read.signal);

          return new Map([
            ['run_1', true],
            ['run_2', false],
          ]);
        },
      }),
      partial<LoggerPort>({}),
    );

    const scored = await adapter.scored({
      workspaceId: 'ws_1',
      teamId: 'team_1',
      code: signalCodeOf({ mode: 'context-pressure', share: 0.6 }),
      runs,
    });

    expect(asked).toEqual([{ mode: 'context-pressure', share: 0.6 }]);
    expect([...scored.entries()]).toEqual([
      ['run_1', 'shown'],
      ['run_2', 'clear'],
      ['run_3', 'unread'],
    ]);
  });

  it('leaves every run unread for a code it cannot read, and says so', async () => {
    const logged: unknown[] = [];
    const adapter = new PatternSignalRuns(
      partial<PatternSignals>({
        scored: async () => {
          throw new Error('not asked');
        },
      }),
      partial<LoggerPort>({
        error: (fields: unknown) => {
          logged.push(fields);
        },
      }),
    );

    const scored = await adapter.scored({
      workspaceId: 'ws_1',
      teamId: 'team_1',
      code: '{"mode":"unknown"}',
      runs,
    });

    expect([...scored.values()]).toEqual(['unread', 'unread', 'unread']);
    expect(logged).toEqual([{ code: '{"mode":"unknown"}' }]);
  });
});
