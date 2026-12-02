import {
  type CheckSuiteReport,
  HeadCheckSuites,
} from '@github/domain/value-objects/head-check-suites.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-11-30T22:11:00.000Z');
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);

const report = (over: Partial<CheckSuiteReport> = {}): CheckSuiteReport => ({
  id: 1,
  head: 'b0236dc6',
  app: 'GitHub Actions',
  conclusion: 'failure',
  completedAt: AT,
  ...over,
});

describe('HeadCheckSuites', () => {
  it('is failing once a suite on the head failed, and names its app', () => {
    const checks = HeadCheckSuites.first(report()).reported(
      report({ id: 2, app: 'CodeQL', conclusion: 'success' }),
    );

    expect(checks.state).toBe('failing');
    expect(checks.failed).toEqual(['GitHub Actions']);
  });

  it('is passing once a failed suite passes on a re-run', () => {
    const checks = HeadCheckSuites.first(report()).reported(
      report({ conclusion: 'success', completedAt: later(5) }),
    );

    expect(checks.state).toBe('passing');
    expect(checks.failed).toEqual([]);
  });

  it('keeps the later report of a suite that arrives out of order', () => {
    const checks = HeadCheckSuites.first(
      report({ conclusion: 'success', completedAt: later(5) }),
    ).reported(report());

    expect(checks.state).toBe('passing');
  });

  it('reports none after a push, until a suite completes on the new head', () => {
    const pushed = HeadCheckSuites.pushedTo('c0ffee11');

    expect(pushed.state).toBe('none');
    expect(pushed.reported(report({ head: 'c0ffee11' })).state).toBe('failing');
  });

  it('ignores a suite on another commit once a push named the head', () => {
    const pushed = HeadCheckSuites.pushedTo('c0ffee11');

    expect(pushed.reported(report({ completedAt: later(9) }))).toBe(pushed);
  });

  it('takes a later suite on another commit as the head while no push named it', () => {
    const first = HeadCheckSuites.first(report());

    expect(
      first.reported(
        report({
          head: 'c0ffee11',
          conclusion: 'success',
          completedAt: later(3),
        }),
      ),
    ).toMatchObject({ head: 'c0ffee11', state: 'passing' });
    expect(
      first.reported(report({ head: 'c0ffee11', completedAt: later(-3) })),
    ).toBe(first);
  });

  it('names a suite without an app by its id', () => {
    expect(HeadCheckSuites.first(report({ app: null, id: 42 })).failed).toEqual(
      ['Check suite 42'],
    );
  });

  it('names the failed checks it read, in place of the app', () => {
    expect(
      HeadCheckSuites.first(report({ failed: ['api / test', 'api / lint'] }))
        .failed,
    ).toEqual(['api / test', 'api / lint']);
  });

  it('keeps the names when the same completion is reported again without them, whichever arrives first', () => {
    const named = HeadCheckSuites.first(report({ failed: ['api / test'] }));

    expect(named.reported(report())).toBe(named);
    expect(
      HeadCheckSuites.first(report()).reported(
        report({ failed: ['api / test'] }),
      ).failed,
    ).toEqual(['api / test']);
  });

  it('forgets the names once the suite completes again, as on a re-run', () => {
    expect(
      HeadCheckSuites.first(report({ failed: ['api / test'] })).reported(
        report({ completedAt: later(5) }),
      ).failed,
    ).toEqual(['GitHub Actions']);
  });
});
