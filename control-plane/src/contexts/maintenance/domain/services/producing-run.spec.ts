import {
  countedRunOf,
  countsAgainstPullRequestText,
  producingRunOf,
  pullRequestWriterOf,
  runOfConcern,
  unattributedReasonOf,
} from '@maintenance/domain/services/producing-run';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-03T02:40:00.000Z');

const API = Repository.of('acme/api');

const run = (
  id: string,
  minutesBefore: number,
  heads: { started: string | null; ended: string },
  changed: readonly string[] = [],
) => ({
  id,
  orderedAt: new Date(AT.getTime() - minutesBefore * 60_000),
  heads: [{ folder: 'api', ...heads }],
  changed,
  pullRequestWrites: [] as { repository: string | null; at: Date }[],
});

const triage = run('triage', 18, { started: 'c0', ended: 'c0' });
const build = run('build', 16, { started: 'c0', ended: 'c1' }, [
  'api/CHANGELOG.md',
  'api/src/stats.ts',
]);
const review = run('review', 13, { started: 'c1', ended: 'c1' });
const rebuild = run('rebuild', 9, { started: 'c1', ended: 'c2' }, [
  'api/src/stats.ts',
]);
const reviewAgain = run('review-again', 8, { started: 'c2', ended: 'c2' });
const RUNS = [triage, build, review, rebuild, reviewAgain];

const about = (over: { path?: string | null; head?: string | null } = {}) => ({
  repository: API,
  path: over.path ?? null,
  head: over.head ?? null,
  at: AT,
});

describe('the run a correction is about', () => {
  it('is the last run that changed the file, not the review run it was said during', () => {
    expect(producingRunOf(RUNS, about({ path: 'CHANGELOG.md' }))?.id).toBe(
      'build',
    );
    expect(producingRunOf(RUNS, about({ path: 'src/stats.ts' }))?.id).toBe(
      'rebuild',
    );
  });

  it('stops at the commit the person reviewed', () => {
    expect(
      producingRunOf(RUNS, about({ path: 'src/stats.ts', head: 'c1' }))?.id,
    ).toBe('build');
  });

  it('is the last run that committed when the correction is about the whole pull request or a file no run changed', () => {
    expect(producingRunOf(RUNS, about())?.id).toBe('rebuild');
    expect(producingRunOf(RUNS, about({ path: 'README.md' }))?.id).toBe(
      'rebuild',
    );
  });

  it('leaves out runs ordered after the correction and runs in other repositories', () => {
    expect(
      producingRunOf(RUNS, {
        ...about(),
        at: new Date(AT.getTime() - 12 * 60_000),
      })?.id,
    ).toBe('build');
    expect(
      producingRunOf(RUNS, {
        ...about(),
        repository: Repository.of('acme/web'),
      }),
    ).toBeNull();
  });

  it('takes a run that recorded no start as starting where the run before it ended', () => {
    const unstarted = (each: ReturnType<typeof run>) => ({
      ...each,
      heads: each.heads.map((head) => ({ ...head, started: null })),
    });

    expect(
      producingRunOf(RUNS.map(unstarted), about({ path: 'CHANGELOG.md' }))?.id,
    ).toBe('build');
    expect(producingRunOf([unstarted(review)], about())).toBeNull();
  });

  it('is none when no run committed', () => {
    expect(producingRunOf([triage, review], about())).toBeNull();
  });

  it('is the run that made the reviewed commit even when the review is stamped before every run (R11-P3-3)', () => {
    const early = { at: new Date(AT.getTime() - 60 * 60_000) };

    expect(
      producingRunOf(RUNS, { ...about({ head: 'c1' }), ...early })?.id,
    ).toBe('build');
    expect(
      producingRunOf(RUNS, {
        ...about({ path: 'src/stats.ts', head: 'c2' }),
        ...early,
      })?.id,
    ).toBe('rebuild');
  });

  it('goes by the runs’ own order when a later run ends on the reviewed commit too', () => {
    const idle = run('idle', -30, { started: 'c1', ended: 'c1' });

    expect(
      producingRunOf([triage, build, review, idle], about({ head: 'c1' }))?.id,
    ).toBe('build');
  });

  it('goes by time only for a commit no run made', () => {
    expect(
      producingRunOf(RUNS, {
        ...about({ head: 'c9' }),
        at: new Date(AT.getTime() - 12 * 60_000),
      })?.id,
    ).toBe('build');
  });
});

describe('why a correction found no run (R11-P3-3)', () => {
  it('names an unknown commit only when no run ended at it', () => {
    expect(unattributedReasonOf(RUNS, about({ head: 'c9' }))).toBe(
      'unknown-commit',
    );
    expect(unattributedReasonOf(RUNS, about({ head: 'c0' }))).toBe(
      'no-run-before',
    );
    expect(unattributedReasonOf(RUNS, about())).toBe('no-run-before');
    expect(unattributedReasonOf(RUNS, null)).toBeNull();
  });
});

describe('the run that wrote the pull request’s text (R8-22b)', () => {
  const minutes = (before: number) => new Date(AT.getTime() - before * 60_000);
  const writing = (
    each: ReturnType<typeof run>,
    writes: readonly { repository: string | null; at: Date }[],
  ) => ({ ...each, pullRequestWrites: writes });
  const opened = writing(review, [{ repository: null, at: minutes(12) }]);
  const retitled = writing(reviewAgain, [
    { repository: 'acme/api', at: minutes(7) },
  ]);
  const elsewhere = writing(rebuild, [
    { repository: 'acme/web', at: minutes(5) },
  ]);
  const runs = [triage, build, opened, elsewhere, retitled];

  it('is the run that last opened or retitled the pull request of the repository before the correction', () => {
    expect(pullRequestWriterOf(runs, { repository: API, at: AT })?.id).toBe(
      'review-again',
    );
    expect(
      pullRequestWriterOf(runs, { repository: API, at: minutes(10) })?.id,
    ).toBe('review');
    expect(
      pullRequestWriterOf(runs, { repository: API, at: minutes(13) }),
    ).toBeNull();
  });

  it('takes a write that names the owner only for that repository', () => {
    const named = (repository: string) =>
      pullRequestWriterOf(
        [writing(review, [{ repository, at: minutes(12) }])],
        {
          repository: API,
          at: AT,
        },
      )?.id ?? null;

    expect(named('acme/api')).toBe('review');
    expect(named('API')).toBe('review');
    expect(named('other/api')).toBeNull();
  });

  it('counts a review of the whole pull request against it only in a pattern about the pull request’s text', () => {
    const whole = {
      source: 'review-comment' as const,
      place: CorrectionPlace.of({ repository: API }),
    };
    const onAFile = {
      ...whole,
      place: CorrectionPlace.of({ repository: API, path: 'README.md' }),
    };
    const runsOf = { change: 'build', pullRequest: 'review' };

    expect(runOfConcern('pull-request', whole, runsOf)).toBe('review');
    expect(runOfConcern('change', whole, runsOf)).toBe('build');
    expect(runOfConcern('pull-request', onAFile, runsOf)).toBe('build');
    expect(
      runOfConcern('pull-request', whole, { ...runsOf, pullRequest: null }),
    ).toBe('build');
    expect(
      countsAgainstPullRequestText('pull-request', {
        source: 'push',
        place: whole.place,
      }),
    ).toBe(false);
  });

  it('moves a correction itself only when every pattern it is in is about the pull request’s text', () => {
    const whole = {
      source: 'review-comment' as const,
      place: CorrectionPlace.of({ repository: API }),
    };
    const runsOf = { change: 'build', pullRequest: 'review' };

    expect(countedRunOf(['pull-request'], whole, runsOf)).toBe('review');
    expect(countedRunOf(['pull-request', 'change'], whole, runsOf)).toBe(
      'build',
    );
    expect(countedRunOf([], whole, runsOf)).toBe('build');
  });
});
