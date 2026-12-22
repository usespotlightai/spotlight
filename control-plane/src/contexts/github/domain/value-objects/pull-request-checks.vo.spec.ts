import {
  type CheckSuiteReport,
  PullRequestChecks,
  type ScheduledRerun,
  type SuiteRerun,
} from '@github/domain/value-objects/pull-request-checks.vo';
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

describe('PullRequestChecks', () => {
  it('is failing once a suite on the head failed, and names its app', () => {
    const checks = PullRequestChecks.first(report()).reported(
      report({ id: 2, app: 'CodeQL', conclusion: 'success' }),
    );

    expect(checks.state).toBe('failing');
    expect(checks.failed).toEqual(['GitHub Actions']);
  });

  it('is passing once a failed suite passes on a re-run', () => {
    const checks = PullRequestChecks.first(report()).reported(
      report({ conclusion: 'success', completedAt: later(5) }),
    );

    expect(checks.state).toBe('passing');
    expect(checks.failed).toEqual([]);
  });

  it('keeps the later report of a suite that arrives out of order', () => {
    const checks = PullRequestChecks.first(
      report({ conclusion: 'success', completedAt: later(5) }),
    ).reported(report());

    expect(checks.state).toBe('passing');
  });

  it('reports none after a push, until a suite completes on the new head', () => {
    const pushed = PullRequestChecks.pushed('c0ffee11', AT);

    expect(pushed.state).toBe('none');
    expect(pushed.reported(report({ head: 'c0ffee11' })).state).toBe('failing');
  });

  it('counts no suite on another commit once a push named the head', () => {
    const pushed = PullRequestChecks.pushed('c0ffee11', AT);
    const elsewhere = pushed.reported(report({ completedAt: later(9) }));

    expect(elsewhere).toMatchObject({ head: 'c0ffee11', state: 'none' });
    expect(elsewhere.pushedTo('d1', later(10)).elsewhere).toEqual([]);
  });

  it('takes a later suite on another commit as the head while no push named it', () => {
    const first = PullRequestChecks.first(report());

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
    ).toMatchObject({ head: 'b0236dc6', state: 'failing' });
  });

  it('names a suite without an app by its id', () => {
    expect(
      PullRequestChecks.first(report({ app: null, id: 42 })).failed,
    ).toEqual(['Check suite 42']);
  });

  it('names the failed checks it read, in place of the app', () => {
    expect(
      PullRequestChecks.first(report({ failed: ['api / test', 'api / lint'] }))
        .failed,
    ).toEqual(['api / test', 'api / lint']);
  });

  it('keeps the names when the same completion is reported again without them, whichever arrives first', () => {
    const named = PullRequestChecks.first(report({ failed: ['api / test'] }));

    expect(named.reported(report())).toBe(named);
    expect(
      PullRequestChecks.first(report()).reported(
        report({ failed: ['api / test'] }),
      ).failed,
    ).toEqual(['api / test']);
  });

  it('forgets the names once the suite completes again, as on a re-run', () => {
    expect(
      PullRequestChecks.first(report({ failed: ['api / test'] })).reported(
        report({ completedAt: later(5) }),
      ).failed,
    ).toEqual(['GitHub Actions']);
  });

  describe('running again checks that failed on GitHub', () => {
    const rerun = (over: Partial<SuiteRerun> = {}): SuiteRerun => ({
      suite: 1,
      runs: [7],
      checks: ['api / test'],
      failedAt: AT,
      dueAt: later(1),
      ...over,
    });
    const scheduled = (over: Partial<ScheduledRerun> = {}): ScheduledRerun => ({
      ...rerun(),
      requestedAt: null,
      ...over,
    });

    it('is due once its wait is over, and not before', () => {
      const checks = PullRequestChecks.first(report()).rerunning(
        'b0236dc6',
        rerun(),
      );

      expect(checks.rerunsDueBy(AT)).toEqual([]);
      expect(checks.rerunsDueBy(later(1))).toEqual([scheduled()]);
    });

    it('is no longer due once requested', () => {
      const checks = PullRequestChecks.first(report())
        .rerunning('b0236dc6', rerun())
        .rerunsRequested([1], later(1));

      expect(checks.rerunsDueBy(later(5))).toEqual([]);
    });

    it('is not scheduled again when GitHub delivers the same failure again after the request', () => {
      const requested = PullRequestChecks.first(report())
        .rerunning('b0236dc6', rerun())
        .rerunsRequested([1], later(1));

      expect(requested.rerunning('b0236dc6', rerun())).toBe(requested);
      expect(requested.rerunsDueBy(later(9))).toEqual([]);
    });

    it('is not scheduled for a failure older than a completion of the suite it knows', () => {
      const checks = PullRequestChecks.first(report({ completedAt: later(3) }));

      expect(checks.rerunning('b0236dc6', rerun())).toBe(checks);
    });

    it('keeps one rerun per suite: a later failure of the suite replaces it', () => {
      const checks = PullRequestChecks.first(report())
        .rerunning('b0236dc6', rerun())
        .rerunsRequested([1], later(1))
        .rerunning('b0236dc6', rerun({ failedAt: later(4), dueAt: later(9) }));

      expect(checks.reruns).toEqual([
        scheduled({ failedAt: later(4), dueAt: later(9) }),
      ]);
    });

    it('gives back and forgets a requested rerun GitHub refused', () => {
      const checks = PullRequestChecks.first(report())
        .rerunning('b0236dc6', rerun())
        .rerunsRequested([1], later(1));
      const { next, refused } = checks.rerunRefused(rerun());

      expect(refused?.checks).toEqual(['api / test']);
      expect(next.reruns).toEqual([]);
    });

    it('refuses nothing that it did not request, or a later failure of the suite', () => {
      const checks = PullRequestChecks.first(report()).rerunning(
        'b0236dc6',
        rerun(),
      );

      expect(checks.rerunRefused(rerun()).refused).toBeNull();
      expect(
        checks
          .rerunsRequested([1], later(1))
          .rerunRefused(rerun({ failedAt: later(4) })).refused,
      ).toBeNull();
    });

    it('runs nothing again for a commit a push left behind', () => {
      const checks = PullRequestChecks.pushed('c1', AT).rerunning(
        'b0236dc6',
        rerun(),
      );

      expect(checks.reruns).toEqual([]);
    });

    it('forgets the rerun once the head is pushed', () => {
      const checks = PullRequestChecks.first(report())
        .rerunning('b0236dc6', rerun())
        .pushedTo('c1', later(1));

      expect(checks.reruns).toEqual([]);
    });

    it('starts on a newer head that no push named yet', () => {
      const checks = PullRequestChecks.first(report()).rerunning(
        'c1',
        rerun({ failedAt: later(2) }),
      );

      expect(checks.head).toBe('c1');
      expect(checks.reruns).toEqual([scheduled({ failedAt: later(2) })]);
    });

    it('keeps the rerun when the failure it reruns is reported', () => {
      const checks = PullRequestChecks.of({
        head: 'b0236dc6',
        pushed: false,
        suites: [],
        reruns: [scheduled()],
      }).reported(report());

      expect(checks.reruns).toEqual([scheduled()]);
    });

    it('drops the rerun once the suite completed again, as when a person ran it again', () => {
      const checks = PullRequestChecks.first(report())
        .rerunning('b0236dc6', rerun())
        .reported(report({ conclusion: 'success', completedAt: later(1) }));

      expect(checks.reruns).toEqual([]);
    });
  });

  it('refuses the time of a push that never came, and a commit held twice', () => {
    const waiting = { head: 'd1', suites: [], reruns: [] };
    const stored = { head: 'c0ffee11', pushed: true, suites: [] };

    expect(() =>
      PullRequestChecks.of({ ...stored, pushed: false, pushedAt: AT }),
    ).toThrow('have the time of a push that never came');
    expect(() =>
      PullRequestChecks.of({ ...stored, elsewhere: [waiting, waiting] }),
    ).toThrow('hold a commit twice');
    expect(() =>
      PullRequestChecks.of({
        ...stored,
        elsewhere: [{ ...waiting, head: 'c0ffee11' }],
      }),
    ).toThrow('hold a commit twice');
  });

  it('lets only the ten commits heard of last wait for their push', () => {
    const checks = Array.from({ length: 12 }, (_, index) => index).reduce(
      (known, index) =>
        known.reported(
          report({ head: `c${index}`, completedAt: later(index) }),
        ),
      PullRequestChecks.pushed('c0ffee11', AT),
    );

    expect(checks.elsewhere).toHaveLength(10);
    expect(checks.elsewhere.map(({ head }) => head)).not.toContain('c1');
    expect(checks.elsewhere.map(({ head }) => head)).toContain('c2');
  });
});
