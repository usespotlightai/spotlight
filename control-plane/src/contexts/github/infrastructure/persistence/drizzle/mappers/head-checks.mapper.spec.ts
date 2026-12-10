import { HeadCheckSuites } from '@github/domain/value-objects/head-check-suites.vo';
import {
  headChecksOf,
  storedHeadChecksOf,
} from '@github/infrastructure/persistence/drizzle/mappers/head-checks.mapper';
import type { StoredHeadChecks } from '@github/infrastructure/persistence/drizzle/schemas/pull-request.schema';
import { describe, expect, it } from 'vitest';

const COMPLETED = '2027-05-30T10:00:00.000Z';

const stored: StoredHeadChecks = {
  head: 'abc123',
  pushed: true,
  suites: [
    {
      id: 1,
      app: 'GitHub Actions',
      conclusion: 'failure',
      completedAt: COMPLETED,
      failed: ['api / test'],
    },
    { id: 2, app: null, conclusion: 'success', completedAt: COMPLETED },
  ],
};

describe('headChecksOf', () => {
  it('takes back no head checks as none', () => {
    expect(headChecksOf(null)).toBeNull();
  });

  it('takes back the head, whether a push named it, and each suite with its completion time', () => {
    expect(headChecksOf(stored)).toEqual(
      HeadCheckSuites.of({
        head: 'abc123',
        pushed: true,
        suites: [
          {
            id: 1,
            app: 'GitHub Actions',
            conclusion: 'failure',
            completedAt: new Date(COMPLETED),
            failed: ['api / test'],
          },
          {
            id: 2,
            app: null,
            conclusion: 'success',
            completedAt: new Date(COMPLETED),
            failed: [],
          },
        ],
      }),
    );
  });

  it('takes back the failed checks of the head', () => {
    expect(headChecksOf(stored)?.failed).toEqual(['api / test']);
  });
});

describe('a rerun of checks that failed on GitHub', () => {
  it('is stored and taken back the same', () => {
    const rerun = {
      suite: 1,
      runs: [7, 8],
      failedAt: new Date(COMPLETED),
      dueAt: new Date('2027-05-30T10:01:00.000Z'),
    };
    const checks = headChecksOf(stored)?.rerunning('abc123', rerun) ?? null;

    expect(storedHeadChecksOf(checks)?.reruns).toEqual([
      {
        suite: 1,
        runs: [7, 8],
        failedAt: COMPLETED,
        dueAt: '2027-05-30T10:01:00.000Z',
      },
    ]);
    expect(headChecksOf(storedHeadChecksOf(checks))?.reruns).toEqual([rerun]);
  });
});

describe('storedHeadChecksOf', () => {
  it('stores no head checks as none', () => {
    expect(storedHeadChecksOf(null)).toBeNull();
  });

  it('stores head checks so they are taken back the same', () => {
    const checks = headChecksOf(stored);

    expect(storedHeadChecksOf(checks)).toEqual({
      ...stored,
      suites: stored.suites.map((each) => ({ failed: [], ...each })),
      reruns: [],
    });
    expect(headChecksOf(storedHeadChecksOf(checks))).toEqual(checks);
  });
});
