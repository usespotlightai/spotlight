import { RecordHistoryCheckHandler } from '@maintenance/application/commands/handlers/record-history-check.handler';
import { RecordHistoryCheckCommand } from '@maintenance/application/commands/record-history-check.command';
import type { CheckedRuns } from '@maintenance/application/services/checked-runs.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-11-20T10:00:00.000Z');

const COMMAND = new RecordHistoryCheckCommand('run_1', 'runner_1', 'npm test', [
  {
    correctionId: 'pattern_1_1',
    outcome: 'caught',
    paths: ['src/a.ts'],
    pathsOmitted: 0,
  },
]);

const handlerWith = (
  conflicts: number,
  replayedAsOf: Date | null = null,
  gone = false,
) => {
  const read = aFiledPattern('pattern_1', AT);
  const latest = aFiledPattern('pattern_1', AT);
  const saved: Pattern[] = [];
  let refused = 0;
  const handler = new RecordHistoryCheckHandler(
    partial<CheckedRuns>({
      held: async () => ({ pattern: read, setups: new Map(), replayedAsOf }),
    }),
    partial<PatternRepository>({
      find: async () => (gone ? null : latest),
      save: async (pattern) => {
        if (refused < conflicts) {
          refused += 1;
          throw new PatternVersionConflictError();
        }
        saved.push(pattern);
      },
    }),
    { now: () => AT, sleep: async () => {} },
  );

  return { handler, saved };
};

describe('recording a history check', () => {
  it('records the check on the pattern as it is now when a correction joined it meanwhile', async () => {
    const { handler, saved } = handlerWith(1);

    await expect(handler.execute(COMMAND)).resolves.toMatchObject({
      caught: 1,
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.historyCheck?.command).toBe('npm test');
    expect(saved[0]?.historyCheck?.at).toEqual(AT);
  });

  it('tallies a replay’s check without recording it on the pattern', async () => {
    const { handler, saved } = handlerWith(0, AT);

    await expect(handler.execute(COMMAND)).resolves.toMatchObject({
      caught: 1,
    });
    expect(saved).toEqual([]);
  });

  it('refuses a replay’s check about another pattern’s correction', async () => {
    const { handler } = handlerWith(0, AT);

    await expect(
      handler.execute(
        new RecordHistoryCheckCommand('run_1', 'runner_1', 'npm test', [
          {
            correctionId: 'other_1',
            outcome: 'caught',
            paths: [],
            pathsOmitted: 0,
          },
        ]),
      ),
    ).rejects.toThrow('history check reports only corrections of its pattern');
  });

  it('keeps the commits it ran on, and has the open pull requests of the fix judged again', async () => {
    const { handler, saved } = handlerWith(0);

    await handler.execute(
      new RecordHistoryCheckCommand(
        COMMAND.runId,
        COMMAND.runnerId,
        COMMAND.command,
        COMMAND.results,
        [{ repository: 'acme/api', commit: 'abc1234' }],
      ),
    );

    expect(saved[0]?.historyCheck?.commitIn('Acme/API')).toBe('abc1234');
    expect(saved[0]?.pullEvents()).toContainEqual(
      expect.objectContaining({
        kind: 'pattern.checked',
        fixedIn: saved[0]?.fixedIn,
      }),
    );
  });

  it('refuses it when the pattern was deleted meanwhile', async () => {
    const { handler, saved } = handlerWith(1, null, true);

    await expect(handler.execute(COMMAND)).rejects.toBeInstanceOf(
      TranslatedDomainError,
    );
    expect(saved).toEqual([]);
  });

  it('gives up after a few conflicts in a row', async () => {
    const { handler, saved } = handlerWith(3);

    await expect(handler.execute(COMMAND)).rejects.toThrow(
      new PatternVersionConflictError().message,
    );
    expect(saved).toEqual([]);
  });
});
