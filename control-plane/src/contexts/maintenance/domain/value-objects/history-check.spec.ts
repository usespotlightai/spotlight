import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  HistoryCheck,
  MAX_CHECKED_PATH,
  MAX_CHECKED_PATHS,
} from '@maintenance/domain/value-objects/history-check';
import { describe, expect, it } from 'vitest';

const checked = (paths: readonly string[], pathsOmitted = 0) =>
  HistoryCheck.of({
    command: 'npm run lint',
    at: new Date('2026-11-20T10:00:00.000Z'),
    results: [
      {
        correctionId: CorrectionId.of('corr_1'),
        outcome: 'caught',
        paths,
        pathsOmitted,
      },
    ],
  });

describe('a history check', () => {
  it('keeps the paths a check flagged up to its limits', () => {
    const paths = Array.from(
      { length: MAX_CHECKED_PATHS },
      (_, at) =>
        `${'a'.repeat(MAX_CHECKED_PATH - 8)}/${String(at).padStart(4, '0')}.ts`,
    );

    expect(checked(paths).results[0]?.paths).toHaveLength(MAX_CHECKED_PATHS);
  });

  it('refuses too many paths for one correction', () => {
    expect(() =>
      checked(
        Array.from({ length: MAX_CHECKED_PATHS + 1 }, (_, at) => `${at}.ts`),
      ),
    ).toThrow(InvalidPatternError);
  });

  it('refuses a path that is too long', () => {
    expect(() => checked(['a'.repeat(MAX_CHECKED_PATH + 1)])).toThrow(
      InvalidPatternError,
    );
  });

  it('keeps how many paths the runner left out, and refuses a count that is not a whole number of at least 0', () => {
    expect(checked(['a.ts'], 120).results[0]?.pathsOmitted).toBe(120);
    expect(() => checked(['a.ts'], -1)).toThrow(InvalidPatternError);
    expect(() => checked(['a.ts'], 1.5)).toThrow(InvalidPatternError);
  });

  it('reports each correction once, and at least one', () => {
    const reported = (...ids: readonly string[]) =>
      HistoryCheck.of({
        command: 'npm run lint',
        at: new Date('2026-11-20T10:00:00.000Z'),
        results: ids.map((id) => ({
          correctionId: CorrectionId.of(id),
          outcome: 'caught',
          paths: [],
          pathsOmitted: 0,
        })),
      });

    expect(reported('corr_1', 'corr_2').tally.caught).toBe(2);
    expect(() => reported('corr_1', 'corr_1')).toThrow(InvalidPatternError);
    expect(() => reported()).toThrow(InvalidPatternError);
  });

  it('names the command it ran, in at most 2,000 characters', () => {
    const ran = (command: string) =>
      HistoryCheck.of({
        command,
        at: new Date('2026-11-20T10:00:00.000Z'),
        results: checked([]).results,
      });

    expect(ran('a'.repeat(2_000)).command).toHaveLength(2_000);
    expect(() => ran('a'.repeat(2_001))).toThrow(InvalidPatternError);
    expect(() => ran('   ')).toThrow(InvalidPatternError);
  });

  it('keeps one commit per repository it ran on, and finds it by any case of the name', () => {
    const at = new Date('2026-11-20T10:00:00.000Z');
    const results = [
      {
        correctionId: CorrectionId.of('corr_1'),
        outcome: 'caught' as const,
        paths: [],
        pathsOmitted: 0,
      },
    ];
    const check = HistoryCheck.of({
      command: 'npm run lint',
      at,
      results,
      commits: [{ repository: 'acme/api', commit: 'abc1234' }],
    });

    expect(check.commitIn('Acme/API')).toBe('abc1234');
    expect(check.commitIn('acme/web')).toBeNull();
    expect(checked(['a.ts']).commitIn('acme/api')).toBeNull();
    expect(() =>
      HistoryCheck.of({
        command: 'npm run lint',
        at,
        results,
        commits: [{ repository: 'acme/api', commit: 'not a commit' }],
      }),
    ).toThrow(InvalidPatternError);
    expect(() =>
      HistoryCheck.of({
        command: 'npm run lint',
        at,
        results,
        commits: [
          { repository: 'acme/api', commit: 'abc1234' },
          { repository: 'acme/api', commit: 'bcd2345' },
        ],
      }),
    ).toThrow(InvalidPatternError);
  });
});
