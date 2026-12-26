import { changeResultOf } from '@replays/domain/services/entry-result';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { EntryJudging } from '@replays/domain/value-objects/entry-judging.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  checksLost,
  checksOf,
  checksRow,
  LOST_CHECKS,
} from '@replays/infrastructure/persistence/drizzle/mappers/entry-checks.mapper';
import type { StoredEntryChecks } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { describe, expect, it } from 'vitest';

const storedAs = (
  state: string,
  failedAt: readonly string[] = [],
  why: string | null = null,
): StoredEntryChecks => ({ state, failedAt, why });

describe('entry checks mapper', () => {
  it('stores the checks of a run and loads the same ones back', () => {
    const rows = [
      storedAs('failed', ['the whole change']),
      storedAs('unchecked', [], 'queue-timeout'),
      storedAs('passed'),
    ];

    expect(rows.map((each) => checksRow(checksOf(each)))).toEqual(rows);
    expect(checksRow(ChangeChecks.checking())).toEqual(storedAs('checking'));
    expect(checksOf(null)).toBeNull();
    expect(checksRow(null)).toBeNull();
  });

  it('takes the first checks of a run for lost only when they are stored as running beside a recheck', () => {
    const recheck = storedAs('checking');

    for (const first of ['checking', 'generating']) {
      expect(checksLost({ checks: storedAs(first), recheck })).toBe(true);
      expect(checksLost({ checks: storedAs(first), recheck: null })).toBe(
        false,
      );
    }
    for (const first of ['passed', 'failed', 'unchecked', 'absent', 'none']) {
      expect(checksLost({ checks: storedAs(first), recheck })).toBe(false);
    }
    expect(checksLost({ checks: null, recheck })).toBe(false);
  });

  it('scores a run whose first checks were lost as neither passed nor failed, and as ended', () => {
    const verdict = JudgeVerdict.of({
      claimResults: [true],
      claims: ['It drains.'],
      passThreshold: 1,
      model: 'judge/model',
      reference: true,
      reasons: [],
      guidance: null,
    });

    expect(
      changeResultOf(
        { checks: true },
        {
          checks: LOST_CHECKS.checks,
          measures: null,
          judging: EntryJudging.judged(verdict),
        },
      ),
    ).toMatchObject({
      succeeded: null,
      concluded: true,
      reasons: [
        { code: 'check-skipped', detail: 'result-lost' },
        { code: 'judged' },
      ],
    });
  });
});
