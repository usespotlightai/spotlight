import { DecisionSet } from '@change-review/domain/aggregates/decision-set.aggregate';
import { DecisionDispute } from '@change-review/domain/entities/decision-dispute.entity';
import {
  Decision,
  type ProposedDecision,
} from '@change-review/domain/entities/decision.entity';
import { DecisionsRefusedError } from '@change-review/domain/exceptions/decisions-refused.error';
import { InvalidDecisionError } from '@change-review/domain/exceptions/invalid-decision.error';
import { UnknownDecisionError } from '@change-review/domain/exceptions/unknown-decision.error';
import { DecisionDisputeId } from '@change-review/domain/value-objects/decision-dispute-id.vo';
import { DecisionId } from '@change-review/domain/value-objects/decision-id.vo';
import { DecisionMerge } from '@change-review/domain/value-objects/decision-merge.vo';
import { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import { DecisionStatus } from '@change-review/domain/value-objects/decision-status.vo';
import { FilePath } from '@change-review/domain/value-objects/file-path.vo';
import { FollowedPullRequest } from '@change-review/domain/value-objects/followed-pull-request.vo';
import { optionalItems } from '@change-review/testing/optional-items.fake-spec';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-21T10:00:00Z');
const FIRST = RunId.of('run-1');
const SECOND = RunId.of('run-2');
const MAYA = UserId.of('user_maya');
const MERGE = DecisionMerge.of({
  repository: Repository.of('acme/api'),
  commit: 'A'.repeat(40),
  at: NOW,
});

const proposed = (
  change: Partial<ProposedDecision> = {},
): ProposedDecision => ({
  kind: 'trade-off',
  title: 'Retries uploads in the request',
  why: 'A queue would need a worker the service does not run yet.',
  alternatives: ['Retry from a queue'],
  paths: ['src/uploads.ts'],
  ...change,
});

const counting = (prefix: string) => {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}_${next}`;
  };
};

const opened = () =>
  DecisionSet.open({
    id: DecisionSetId.of('set-1'),
    taskId: TaskId.of('task-1'),
    workspaceId: WorkspaceId.of('workspace-1'),
  });

const recording = (
  set: DecisionSet,
  runId: RunId,
  decisions: readonly ProposedDecision[],
  at = NOW,
): DecisionSet => {
  const newId = counting(`${runId.value}_${set.decisions.length}`);

  return set.recordFromRun(
    runId,
    decisions.map((each) =>
      Decision.of(DecisionId.of(newId()), runId, each, at),
    ),
  );
};

const kinds = (set: DecisionSet) => set.pullEvents().map((each) => each.kind);

const itemOf = (decisions: readonly Decision[]): Decision => {
  const first = itemAt(decisions, 0);
  if (!first) throw new Error('nothing decided');

  return first;
};

const LATER = new Date(NOW.getTime() + 60_000);

const pullOf = (repository: Repository, number = 7): PullRequestUrl =>
  PullRequestUrl.of(`https://github.com/${repository.value}/pull/${number}`);

// A close in the order of GitHub's own times.
const closing = (at: Date) => ({ at, stateAt: at });

const knowing = (
  pullRequests: readonly PullRequestUrl[],
  openPullRequests = pullRequests,
) => ({ pullRequests, openPullRequests });

describe('a decision', () => {
  const ID = DecisionId.of('decision_1');

  it('keeps the run that recorded it, cites no journal step, and trims its paths', () => {
    const decision = Decision.of(
      ID,
      FIRST,
      proposed({ paths: [' src/uploads.ts ', 'src/uploads.ts'] }),
      NOW,
    );

    expect(decision.recordedIn).toEqual(FIRST);
    expect(decision.journalSteps).toEqual([]);
    expect(decision.paths.map((each) => each.value)).toEqual([
      'src/uploads.ts',
    ]);
  });

  it('is one of the kinds a reviewer is shown', () => {
    expect(() =>
      Decision.of(ID, FIRST, proposed({ kind: 'opinion' }), NOW),
    ).toThrow(InvalidDecisionError);
  });

  it('covers at least one path, and says which field is wrong', () => {
    expect(() =>
      Decision.of(ID, FIRST, proposed({ paths: [' '] }), NOW),
    ).toThrow(expect.objectContaining({ field: 'paths' }));
    expect(() => Decision.of(ID, FIRST, proposed({ title: ' ' }), NOW)).toThrow(
      expect.objectContaining({ field: 'title' }),
    );
    expect(() =>
      Decision.of(
        ID,
        FIRST,
        proposed({ alternatives: ['a', 'b', 'c', 'd', 'e', 'f'] }),
        NOW,
      ),
    ).toThrow(expect.objectContaining({ field: 'alternatives' }));
  });

  it('comes back as it was stored, with the steps of its run it was drafted from', () => {
    const decision = Decision.rehydrate({
      id: ID,
      kind: 'limitation',
      title: 'x'.repeat(500),
      why: 'Stored before the title limit was tightened.',
      alternatives: [],
      paths: [FilePath.of('src/uploads.ts')],
      recordedIn: FIRST,
      journalSteps: [1],
      disputes: [],
      recordedAt: null,
      withdrawnWith: [],
    });

    expect(decision.title).toHaveLength(500);
    expect([decision.recordedIn, decision.journalSteps]).toEqual([FIRST, [1]]);
  });

  it('never comes back with a dispute about a file it does not cover', () => {
    expect(() =>
      Decision.rehydrate({
        id: ID,
        kind: 'limitation',
        title: 'Retries only once',
        why: 'Backoff is not in the client yet.',
        alternatives: [],
        paths: [FilePath.of('src/uploads.ts')],
        recordedIn: FIRST,
        journalSteps: [1],
        disputes: [
          DecisionDispute.rehydrate({
            id: DecisionDisputeId.of('dispute_1'),
            path: FilePath.of('src/elsewhere.ts'),
            by: MAYA,
            reason: 'No',
            at: NOW,
          }),
        ],
        recordedAt: null,
        withdrawnWith: [],
      }),
    ).toThrow(InconsistentStateError);
  });

  it('is only withdrawn with a pull request', () => {
    const decision = Decision.of(ID, FIRST, proposed(), NOW);

    expect(() => decision.withdraw([])).toThrow(InvalidDecisionError);
  });
});

describe('a decision set, recorded by its run', () => {
  it('records the decisions of the run, each with its own id', () => {
    const recorded = recording(opened(), FIRST, [
      proposed(),
      proposed({ title: 'Second' }),
    ]);

    expect(recorded.decisions.map((each) => each.recordedIn.value)).toEqual([
      FIRST.value,
      FIRST.value,
    ]);
    expect(recorded.decisions.map((each) => each.title)).toEqual([
      'Retries uploads in the request',
      'Second',
    ]);
    expect(new Set(recorded.decisions.map((each) => each.id.value)).size).toBe(
      2,
    );
    expect(recorded.pullEvents()).toContainEqual(
      expect.objectContaining({
        kind: 'decision-set.recorded',
        runId: FIRST,
        recorded: 2,
      }),
    );
    expect(recorded.pullEvents()).toEqual([]);
  });

  it('adds what the run records later to what it recorded before', () => {
    const later = recording(recording(opened(), FIRST, [proposed()]), FIRST, [
      proposed({ title: 'Second' }),
    ]);

    expect(later.decisions.map((each) => each.title)).toEqual([
      'Retries uploads in the request',
      'Second',
    ]);
  });

  it('keeps a decision the run records twice once, and records nothing new', () => {
    const once = recording(opened(), FIRST, [proposed(), proposed()]);
    once.pullEvents();
    const twice = recording(once, FIRST, [proposed()]);

    expect(once.decisions).toHaveLength(1);
    expect(twice).toBe(once);
    expect(kinds(twice)).toEqual([]);
  });

  it('keeps each decision with the run that recorded it, and the steps it cites', () => {
    const drafted = DecisionSet.rehydrate({
      id: DecisionSetId.of('set-1'),
      taskId: TaskId.of('task-1'),
      workspaceId: WorkspaceId.of('workspace-1'),
      recorded: [
        Decision.rehydrate({
          id: DecisionId.of('decision_drafted'),
          kind: 'limitation',
          title: 'Retries only once',
          why: 'Backoff is not in the client yet.',
          alternatives: [],
          paths: [FilePath.of('src/uploads.ts')],
          recordedIn: FIRST,
          journalSteps: [3],
          disputes: [],
          recordedAt: null,
          withdrawnWith: [],
        }),
      ],
      status: DecisionStatus.proposed(),
      pullRequests: [],
      version: 1,
    });

    const later = recording(drafted, SECOND, [proposed({ title: 'Second' })]);

    expect(
      later.decisions.map((each) => [
        each.title,
        each.recordedIn.value,
        each.journalSteps,
      ]),
    ).toEqual([
      ['Retries only once', FIRST.value, [3]],
      ['Second', SECOND.value, []],
    ]);
  });

  it('keeps a decision a later run records again once, with the run that first recorded it', () => {
    const once = recording(opened(), FIRST, [proposed()]);
    once.pullEvents();

    const again = recording(once, SECOND, [proposed()]);

    expect(again).toBe(once);
    expect(again.decisions.map((each) => each.recordedIn)).toEqual([FIRST]);
  });

  it('keeps the time a decision was last recorded, and records nothing new', () => {
    const once = recording(opened(), FIRST, [proposed()]);
    once.pullEvents();

    const again = recording(once, SECOND, [proposed()], LATER);

    expect(
      again.decisions.map((each) => [each.recordedIn, each.recordedAt]),
    ).toEqual([[FIRST, LATER]]);
    expect(kinds(again)).toEqual([]);
    expect(recording(again, FIRST, [proposed()], NOW)).toBe(again);
  });

  it('takes in only decisions of the run that records them', () => {
    expect(() =>
      opened().recordFromRun(FIRST, [
        Decision.of(DecisionId.of('decision_1'), SECOND, proposed(), NOW),
      ]),
    ).toThrow(InvalidDecisionError);
  });

  it('records between one and twenty decisions at once', () => {
    const many = Array.from({ length: 21 }, (_, at) =>
      proposed({ title: `Decision ${at}` }),
    );

    expect(() => recording(opened(), FIRST, [])).toThrow(InvalidDecisionError);
    expect(() => recording(opened(), FIRST, many)).toThrow(
      InvalidDecisionError,
    );
  });

  const full = () => {
    const titled = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, at) =>
        proposed({ title: `${prefix} ${at}` }),
      );

    return [titled('One', 20), titled('Two', 20), titled('Three', 10)].reduce(
      (set, decisions) => recording(set, FIRST, decisions),
      opened(),
    );
  };

  it('keeps only so many decisions', () => {
    expect(full().decisions).toHaveLength(50);
    expect(() =>
      recording(full(), SECOND, [proposed({ title: 'One more' })]),
    ).toThrow(DecisionsRefusedError);
  });

  it('counts withdrawn decisions, so that a reopening never brings back too many', () => {
    const pull = pullOf(Repository.of('acme/src'));
    const closed = full().closedUnmerged(
      pull,
      closing(NOW),
      knowing([pull], []),
    );

    expect(closed.decisions).toEqual([]);
    expect(() =>
      recording(closed, SECOND, [proposed({ title: 'One more' })]),
    ).toThrow(DecisionsRefusedError);
    expect(
      recording(closed, SECOND, [proposed({ title: 'One 0' })]).decisions,
    ).toHaveLength(1);
    expect(closed.reopened(pull, LATER).decisions).toHaveLength(50);
  });

  it('never comes back following the same pull request twice', () => {
    const followed = (url: string) =>
      FollowedPullRequest.of(PullRequestUrl.of(url));

    expect(() =>
      DecisionSet.rehydrate({
        id: DecisionSetId.of('set-1'),
        taskId: TaskId.of('task-1'),
        workspaceId: WorkspaceId.of('workspace-1'),
        recorded: [],
        status: DecisionStatus.proposed(),
        pullRequests: [
          followed('https://github.com/acme/api/pull/7'),
          followed('https://github.com/Acme/API/pull/7'),
        ],
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('never comes back following a merged pull request without the time it merged', () => {
    expect(() =>
      FollowedPullRequest.rehydrate({
        url: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
        closedAt: null,
        merged: true,
        stateAt: null,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('never comes back with the same decision twice', () => {
    const recorded = recording(opened(), FIRST, [proposed()]);

    expect(() =>
      DecisionSet.rehydrate({
        id: recorded.id,
        taskId: recorded.taskId,
        workspaceId: recorded.workspaceId,
        recorded: [...recorded.decisions, ...recorded.decisions],
        status: recorded.status,
        pullRequests: [],
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });
});

describe('a decision set, merged', () => {
  it('merges, and keeps the commit of the merge', () => {
    const merged = recording(opened(), FIRST, [proposed()]).merge(
      pullOf(MERGE.repository),
      MERGE,
    );

    expect(merged.status.isMerged).toBe(true);
    expect(merged.status.merges[0]?.commit.value).toBe('a'.repeat(40));
    expect(merged.status.merges[0]?.repository.value).toBe('acme/api');
  });

  it('merges once', () => {
    const merged = recording(opened(), FIRST, [proposed()]).merge(
      pullOf(MERGE.repository),
      MERGE,
    );
    merged.pullEvents();

    expect(
      kinds(
        merged.merge(
          pullOf(MERGE.repository),
          DecisionMerge.of({
            repository: Repository.of('acme/api'),
            commit: 'b'.repeat(40),
            at: NOW,
          }),
        ),
      ),
    ).toEqual([]);
  });

  it('merges only with a merge commit named by its full hash', () => {
    expect(() =>
      DecisionMerge.of({
        repository: Repository.of('acme/api'),
        commit: 'abc123',
        at: NOW,
      }),
    ).toThrow(InvalidDecisionError);
  });
});

describe('a decision set, merged in more than one repository', () => {
  const API = Repository.of('acme/api');
  const WEB = Repository.of('acme/web');
  const mergeOf = (repository: Repository, commit: string) =>
    DecisionMerge.of({ repository, commit: commit.repeat(40), at: NOW });

  const decided = () =>
    recording(opened(), FIRST, [
      proposed({ title: 'Retries uploads', paths: ['api/src/uploads.ts'] }),
      proposed({ title: 'Polls every second', paths: ['web/src/poll.ts'] }),
    ]);

  const titles = (decisions: readonly Decision[]) =>
    decisions.map((each) => each.title);

  it('records one merge for each repository, each with its own commit', () => {
    const merged = decided()
      .merge(pullOf(API), mergeOf(API, 'a'))
      .merge(pullOf(WEB), mergeOf(WEB, 'b'));

    expect(
      merged.status.merges.map((each) => [
        each.repository.value,
        each.commit.value,
      ]),
    ).toEqual([
      ['acme/api', 'a'.repeat(40)],
      ['acme/web', 'b'.repeat(40)],
    ]);
    expect(merged.status.mergeIn(WEB)?.commit.value).toBe('b'.repeat(40));
  });

  it('merges the decisions on a repository’s files only once that repository merges', () => {
    const apiMerged = decided().merge(pullOf(API), mergeOf(API, 'a'));

    expect(titles(apiMerged.mergedIn(API))).toEqual(['Retries uploads']);
    expect(apiMerged.mergedIn(WEB)).toEqual([]);

    const bothMerged = apiMerged.merge(pullOf(WEB), mergeOf(WEB, 'b'));

    expect(titles(bothMerged.mergedIn(WEB))).toEqual(['Polls every second']);
    expect(titles(bothMerged.mergedIn(API))).toEqual(['Retries uploads']);
  });

  it('keeps the first merge of a repository', () => {
    const merged = decided()
      .merge(pullOf(API), mergeOf(API, 'a'))
      .merge(pullOf(API), mergeOf(API, 'c'));

    expect(merged.status.merges.map((each) => each.commit.value)).toEqual([
      'a'.repeat(40),
    ]);
  });

  it('takes no later run and is kept once any repository merges', () => {
    const apiMerged = decided().merge(pullOf(API), mergeOf(API, 'a'));

    expect(() =>
      recording(apiMerged, SECOND, [proposed({ title: 'Later' })]),
    ).toThrow(DecisionsRefusedError);
    expect(
      apiMerged.closedUnmerged(
        pullOf(WEB),
        closing(NOW),
        knowing([pullOf(WEB)], []),
      ).decisions,
    ).toHaveLength(1);
  });

  it('withdraws only the decisions of a repository whose pull request closes unmerged', () => {
    const kept = decided().closedUnmerged(
      pullOf(API),
      closing(NOW),
      knowing([pullOf(API), pullOf(WEB)]),
    );

    expect(titles(kept.decisions)).toEqual(['Polls every second']);
  });

  it('keeps a decision that is also on a repository still open', () => {
    const spanning = recording(opened(), FIRST, [
      proposed({
        title: 'Shares the retry policy',
        paths: ['api/src/uploads.ts', 'web/src/poll.ts'],
      }),
    ]);

    expect(
      titles(
        spanning.closedUnmerged(
          pullOf(API),
          closing(NOW),
          knowing([pullOf(API), pullOf(WEB)]),
        ).decisions,
      ),
    ).toEqual(['Shares the retry policy']);
  });

  it('withdraws every decision once no repository still has an open pull request', () => {
    const pulls = [pullOf(API), pullOf(WEB)];
    const closed = decided()
      .closedUnmerged(pullOf(API), closing(NOW), knowing(pulls))
      .closedUnmerged(
        pullOf(Repository.of('Acme/Web')),
        closing(NOW),
        knowing(pulls),
      );

    expect(closed.decisions).toEqual([]);
    expect(titles(closed.recorded)).toEqual([
      'Retries uploads',
      'Polls every second',
    ]);
  });

  it('brings back only the decisions of the repository whose pull request reopens', () => {
    const pulls = [pullOf(API), pullOf(WEB)];
    const reopened = decided()
      .closedUnmerged(pullOf(API), closing(NOW), knowing(pulls))
      .closedUnmerged(pullOf(WEB), closing(NOW), knowing(pulls))
      .reopened(pullOf(API), LATER);

    expect(titles(reopened.decisions)).toEqual(['Retries uploads']);
  });

  it('does not rehydrate two merges into one repository', () => {
    expect(() =>
      DecisionStatus.rehydrate({
        state: 'merged',
        merges: [mergeOf(API, 'a'), mergeOf(Repository.of('Acme/API'), 'b')],
      }),
    ).toThrow(InconsistentStateError);
  });
});

describe('a decision set, merged in one repository', () => {
  it('merges every decision on the repository’s files, and stays merged', () => {
    const API = Repository.of('acme/api');
    const merged = recording(opened(), FIRST, [
      proposed({ paths: ['api/src/uploads.ts'] }),
      proposed({ title: 'Second', paths: ['api/src/retry.ts'] }),
    ]).merge(pullOf(MERGE.repository), MERGE);

    expect(merged.status.state).toBe('merged');
    expect(merged.mergedIn(API)).toEqual(merged.decisions);
    expect(merged.mergedIn(API)).toHaveLength(2);
    expect(() =>
      recording(merged, SECOND, [proposed({ title: 'Later' })]),
    ).toThrow(DecisionsRefusedError);
    expect(
      merged.closedUnmerged(
        pullOf(API),
        closing(LATER),
        knowing([pullOf(API)], []),
      ),
    ).toBe(merged);
  });
});

describe('a decision set, closed without a merge', () => {
  const API = Repository.of('acme/api');
  const decided = () =>
    recording(opened(), FIRST, [proposed({ paths: ['api/src/uploads.ts'] })]);
  const closed = () =>
    decided().closedUnmerged(pullOf(API), closing(NOW), knowing([pullOf(API)]));

  it('withdraws its decisions when its only pull request closes', () => {
    expect(closed().decisions).toEqual([]);
    expect(closed().recorded).toHaveLength(1);
  });

  it('keeps its decisions while a pull request opened after it in the same repository is open', () => {
    const set = decided().closedUnmerged(
      pullOf(API),
      closing(NOW),
      knowing([pullOf(API), pullOf(API, 8)], [pullOf(API, 8)]),
    );

    expect(set.decisions).toHaveLength(1);
  });

  it('keeps what is already merged', () => {
    const WEB = Repository.of('acme/web');
    const merged = decided()
      .merge(pullOf(MERGE.repository), MERGE)
      .closedUnmerged(pullOf(WEB), closing(NOW), knowing([pullOf(WEB)], []));

    expect(merged.decisions).toHaveLength(1);
  });

  it('keeps what was recorded before a merge was heard, however late, when the next pull request of its repository closes', () => {
    const merged = recording(
      decided(),
      SECOND,
      [proposed({ title: 'Queues uploads', paths: ['api/src/queue.ts'] })],
      LATER,
    ).merge(pullOf(API), MERGE);
    const LAST = new Date(LATER.getTime() + 60_000);

    expect(merged.mergedIn(API)).toHaveLength(2);
    expect(
      merged
        .closedUnmerged(
          pullOf(API, 8),
          closing(LAST),
          knowing([pullOf(API), pullOf(API, 8)], []),
        )
        .mergedIn(API),
    ).toHaveLength(2);
  });

  it('brings back the same decisions, with their disputes, when it reopens', () => {
    const decision = itemOf(decided().decisions);
    const disputed = DecisionSet.rehydrate({
      id: DecisionSetId.of('set-1'),
      taskId: TaskId.of('task-1'),
      workspaceId: WorkspaceId.of('workspace-1'),
      recorded: [decision],
      status: DecisionStatus.proposed(),
      pullRequests: [],
      version: 1,
    }).dispute({
      id: DecisionDisputeId.of('dispute_1'),
      decisionId: decision.id,
      path: FilePath.of('api/src/uploads.ts'),
      reason: 'Retrying hides the outage.',
      by: UserId.of('user_1'),
      now: NOW,
    });

    expect(
      disputed
        .closedUnmerged(pullOf(API), closing(NOW), knowing([pullOf(API)]))
        .reopened(pullOf(API), LATER).decisions,
    ).toEqual(disputed.decisions);
  });

  it('does nothing for a close heard after the reopening that followed it', () => {
    const set = decided()
      .reopened(pullOf(API), LATER)
      .closedUnmerged(pullOf(API), closing(NOW), knowing([pullOf(API)]));

    expect(set.decisions).toHaveLength(1);
  });

  it('follows the order that closes and reopenings are told in', () => {
    expect(closed().reopened(pullOf(API), NOW).decisions).toEqual([]);
    expect(closed().reopened(pullOf(API), LATER).decisions).toHaveLength(1);
    expect(
      closed()
        .reopened(pullOf(API), LATER)
        .closedUnmerged(
          pullOf(API),
          { at: LATER, stateAt: NOW },
          knowing([pullOf(API)]),
        ).decisions,
    ).toHaveLength(1);
  });

  it('judges a decision by the second GitHub gives a close: one recorded in that second goes with it, one after it stays', () => {
    const recordedAfter = (ms: number) =>
      recording(
        opened(),
        FIRST,
        [proposed({ paths: ['api/src/uploads.ts'] })],
        new Date(NOW.getTime() + ms),
      ).closedUnmerged(pullOf(API), closing(NOW), knowing([pullOf(API)]));

    expect(recordedAfter(999).decisions).toEqual([]);
    expect(recordedAfter(1000).decisions).toHaveLength(1);
  });

  it('marks them merged when it merges after all', () => {
    const merged = closed().merge(pullOf(API), MERGE);

    expect(merged.mergedIn(API)).toHaveLength(1);
  });

  it('leaves what was abandoned out of the merge of a pull request opened later', () => {
    const merged = recording(closed(), SECOND, [
      proposed({ title: 'Queues uploads', paths: ['api/src/queue.ts'] }),
    ]).merge(pullOf(API, 8), MERGE);

    expect(merged.mergedIn(API).map((each) => each.title)).toEqual([
      'Queues uploads',
    ]);
  });

  it('keeps what a run recorded after the close, however late the close is heard', () => {
    const late = recording(
      decided(),
      SECOND,
      [proposed({ title: 'Queues uploads', paths: ['api/src/queue.ts'] })],
      LATER,
    ).closedUnmerged(pullOf(API), closing(NOW), knowing([pullOf(API)], []));

    expect(late.decisions.map((each) => each.title)).toEqual([
      'Queues uploads',
    ]);
    expect(
      late
        .merge(pullOf(API, 8), MERGE)
        .mergedIn(API)
        .map((each) => each.title),
    ).toEqual(['Queues uploads']);
  });

  it('keeps what a run recorded again after the close, however late the close is heard', () => {
    const again = proposed({ paths: ['api/src/uploads.ts'] });
    const late = recording(decided(), SECOND, [again], LATER).closedUnmerged(
      pullOf(API),
      closing(NOW),
      knowing([pullOf(API)], []),
    );

    expect(late.decisions.map((each) => each.recordedIn)).toEqual([FIRST]);
  });

  it('withdraws with a pull request it followed that the task no longer names', () => {
    const LAST = new Date(LATER.getTime() + 60_000);
    const both = [pullOf(API), pullOf(API, 8)];
    const set = recording(
      opened(),
      FIRST,
      [proposed({ paths: ['api/src/uploads.ts'] })],
      LATER,
    )
      .closedUnmerged(
        pullOf(API, 8),
        closing(LAST),
        knowing(both, [pullOf(API)]),
      )
      .closedUnmerged(pullOf(API), closing(NOW), knowing([pullOf(API)], []));

    expect(set.decisions).toEqual([]);
    expect(itemOf(set.recorded).withdrawnWith).toEqual([pullOf(API, 8)]);
  });

  it('brings back only what was recorded before the pull request that reopens had closed', () => {
    const LAST = new Date(LATER.getTime() + 60_000);
    const both = recording(
      closed(),
      SECOND,
      [proposed({ title: 'Queues uploads', paths: ['api/src/queue.ts'] })],
      LATER,
    ).closedUnmerged(
      pullOf(API, 8),
      closing(LAST),
      knowing([pullOf(API), pullOf(API, 8)], [pullOf(API, 8)]),
    );

    expect(both.decisions).toEqual([]);
    expect(
      both.reopened(pullOf(API), LAST).decisions.map((each) => each.title),
    ).toEqual(['Retries uploads in the request']);
  });

  it('leaves what was abandoned withdrawn when it reopens after another pull request merged its repository', () => {
    const merged = recording(closed(), SECOND, [
      proposed({ title: 'Queues uploads', paths: ['api/src/queue.ts'] }),
    ]).merge(pullOf(API, 8), MERGE);

    expect(
      merged
        .reopened(pullOf(API), LATER)
        .mergedIn(API)
        .map((each) => each.title),
    ).toEqual(['Queues uploads']);
  });

  it('says when decisions stand again, and nothing when none do', () => {
    const set = closed();
    set.pullEvents();

    expect(kinds(set.reopened(pullOf(API), LATER))).toEqual([
      'decision-set.restored',
    ]);
    expect(kinds(decided().reopened(pullOf(API), LATER))).not.toContain(
      'decision-set.restored',
    );
  });

  it('brings back a withdrawn decision that a later run records again', () => {
    const again = recording(closed(), SECOND, [
      proposed({ paths: ['api/src/uploads.ts'] }),
    ]);

    expect(again.decisions.map((each) => each.recordedIn)).toEqual([FIRST]);
    expect(kinds(again)).toContain('decision-set.recorded');
  });

  it('takes no dispute of a withdrawn decision', () => {
    const set = closed();
    const decision = itemOf(set.recorded);

    expect(() =>
      set.dispute({
        id: DecisionDisputeId.of('dispute_1'),
        decisionId: decision.id,
        path: FilePath.of('api/src/uploads.ts'),
        reason: 'Retrying hides the outage.',
        by: UserId.of('user_1'),
        now: NOW,
      }),
    ).toThrow(UnknownDecisionError);
  });
});

describe('a decision set that follows pull requests before a run records anything', () => {
  const API = Repository.of('acme/api');
  const LAST = new Date(LATER.getTime() + 60_000);
  const both = [pullOf(API), pullOf(API, 8)];
  const decidedLater = (set: DecisionSet) =>
    recording(set, FIRST, [proposed({ paths: ['api/src/uploads.ts'] })], LATER);
  const nextCloses = (set: DecisionSet) =>
    set.closedUnmerged(pullOf(API, 8), closing(LAST), knowing(both, []));

  it('withdraws what is recorded later with the next pull request only', () => {
    const set = nextCloses(
      decidedLater(
        opened().closedUnmerged(
          pullOf(API),
          closing(NOW),
          knowing([pullOf(API)], []),
        ),
      ),
    );

    expect(itemOf(set.recorded).withdrawnWith).toEqual([pullOf(API, 8)]);
  });

  it('merges nothing with a merge, and leaves the merge to the next pull request', () => {
    const merged = opened().merge(pullOf(API), MERGE);

    expect(merged.status.isMerged).toBe(false);

    const set = decidedLater(merged);

    expect(set.merge(pullOf(API), MERGE)).toBe(set);
    expect(nextCloses(set).decisions).toEqual([]);
    expect(
      set
        .merge(
          pullOf(API, 8),
          DecisionMerge.of({
            repository: API,
            commit: 'b'.repeat(40),
            at: LAST,
          }),
        )
        .mergedIn(API),
    ).toHaveLength(1);
  });

  it('merges nothing that was recorded after the merge, however late the merge is heard', () => {
    const set = decidedLater(opened()).merge(pullOf(API), MERGE);

    expect(set.status.isMerged).toBe(false);
    expect(set.decisions).toHaveLength(1);
    expect(
      recording(set, SECOND, [proposed({ title: 'Queues uploads' })], LATER)
        .decisions,
    ).toHaveLength(2);
  });
});

describe('a decision set, disputed', () => {
  const decided = () =>
    recording(opened(), FIRST, [proposed(), proposed({ title: 'Second' })]);
  const dispute = (
    set: DecisionSet,
    over: {
      id?: string;
      decisionId?: DecisionId;
      path?: string;
      reason?: string;
    } = {},
  ) =>
    set.dispute({
      id: DecisionDisputeId.of(over.id ?? 'dispute_1'),
      decisionId: over.decisionId ?? set.decisions[1]?.id,
      path: FilePath.of(over.path ?? 'src/uploads.ts'),
      by: MAYA,
      reason: over.reason ?? ' The client retries twice already. ',
      now: NOW,
    });

  it('records who disputes a decision, and why', () => {
    const set = decided();
    const [first, second] = optionalItems(set.decisions);
    if (first === undefined || second === undefined) {
      throw new Error('expected two decisions');
    }
    const disputed = dispute(set);

    expect(disputed.decisions[1]?.disputes.map((each) => each.reason)).toEqual([
      'The client retries twice already.',
    ]);
    expect(disputed.decisions[0]?.disputes).toEqual([]);
    expect(disputed.pullEvents()).toContainEqual(
      expect.objectContaining({
        kind: 'decision-set.disputed',
        decisionId: second.id,
        path: FilePath.of('src/uploads.ts'),
      }),
    );
    expect(first.id.equals(second.id)).toBe(false);
  });

  it('records every dispute, as a thread of replies', () => {
    const set = decided();
    const disputed = dispute(dispute(set, { reason: 'First thought' }), {
      id: 'dispute_2',
      reason: 'Second thought',
    });

    expect(disputed.decisions[1]?.disputes.map((each) => each.reason)).toEqual([
      'First thought',
      'Second thought',
    ]);
  });

  it('rejects a dispute of a file the decision does not cover, or without a reason', () => {
    expect(() => dispute(decided(), { path: 'src/elsewhere.ts' })).toThrow(
      InvalidDecisionError,
    );
    expect(() => dispute(decided(), { reason: '  ' })).toThrow(
      InvalidDecisionError,
    );
  });

  it('keeps disputes when a later run records more', () => {
    const later = recording(dispute(decided()), SECOND, [
      proposed({ title: 'Third' }),
    ]);

    expect(later.decisions.flatMap((each) => each.disputes)).toHaveLength(1);
    expect(() =>
      dispute(later, { id: 'dispute_2', decisionId: later.decisions[1]?.id }),
    ).not.toThrow();
  });
});
