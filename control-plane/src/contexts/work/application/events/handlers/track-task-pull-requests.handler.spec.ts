import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TrackTaskPullRequests } from '@work/application/events/handlers/track-task-pull-requests.handler';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { CorrelationKeys } from '@work/domain/value-objects/correlation-keys.vo';
import { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import { HeldMark } from '@work/domain/value-objects/held-mark.vo';
import {
  deliveryLineOf,
  lineMapOf,
  repositoryOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { Reaction } from '@work/domain/value-objects/reaction.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const NOTHING_HELD = { line: null, ranksAtHeldMove: [] };

const WORKSPACE = WorkspaceId.of('ws_1');
const NOW = new Date('2026-11-11T10:00:00.000Z');
const CLOSED_AT = new Date('2026-11-11T09:30:00.000Z');
const API = PullRequestUrl.of('https://github.com/acme/api/pull/7');
const DOCS = PullRequestUrl.of('https://github.com/acme/docs/pull/3');
const PERSONS = PullRequestUrl.of('https://github.com/acme/api/pull/8');

let next = 0;
const fresh = () => {
  next += 1;
  return `id_${next}`;
};

const line = deliveryLineOf({
  harness: HarnessId.of('dev'),
  workspaceId: WORKSPACE,
  teamId: TeamId.of('team_1'),
  newId: fresh,
  repositories: [repositoryOf(Repository.of('acme/api'))],
});

const stationIdOf = (key: string) =>
  present(line.stations.find((each) => each.key.value === key)).id;

const owning = (...pullRequests: PullRequestUrl[]) =>
  Task.rehydrate({
    ...Task.add({
      line,
      // oxlint-disable-next-line typescript/no-non-null-assertion -- the delivery line has an entry
      at: line.entry!.id,
      title: TaskTitle.of('Retry uploads'),
      rank: TaskRank.of('i'),
      now: NOW,
      newId: fresh,
    }),
    heldMarks: pullRequests.map((each) =>
      HeldMark.of(Mark.pullRequest(each), NOW),
    ),
    ownedPullRequests: pullRequests.map((each) =>
      OwnedPullRequest.of(each, NOW),
    ),
  });

const sendingClosesTo = (station: StationId) =>
  lineMapOf({
    id: line.id,
    workspaceId: line.workspaceId,
    teamId: line.teamId,
    key: line.key,
    name: line.name,
    stations: line.stations,
    reactions: [
      Reaction.of({
        happening: Happening.of('github.pull_request.closed-unmerged'),
        to: station,
      }),
    ],
  });

const tracking = (stored: readonly Task[], on: LineMap = line) => {
  const saved: Task[] = [];
  const tasks = partial<TaskRepository>({
    owningPullRequest: async (_at: WorkspaceId, pullRequest: PullRequestUrl) =>
      stored.find((each) =>
        each.pullRequests.some((owned) => owned.equals(pullRequest)),
      ) ?? null,
    findByCorrelation: async (_at: WorkspaceId, keys: CorrelationKeys) =>
      stored.filter(
        (each) => keys.branch !== null && each.branch.equals(keys.branch),
      ),
    save: async (each: Task) => {
      saved.push(each);
    },
  });

  return {
    saved,
    handler: new TrackTaskPullRequests(
      tasks,
      { findByStation: async () => on },
      { placementsAt: async () => [] },
      { runIdFor: async () => RunId.of('run_9') },
      { inTransaction: (work) => work() },
      { now: () => NOW, sleep: async () => undefined },
    ),
  };
};

const holding = (to: string, ...pullRequests: PullRequestUrl[]) =>
  Task.rehydrate({
    ...owning(...pullRequests),
    pullRequestsHeldMove: DeferredMove.moveTo(stationIdOf(to)),
  });

describe('TrackTaskPullRequests', () => {
  it('makes the move a pull request close held once the last pull request of the task closes, and starts its run', async () => {
    const owner = holding('code-review', API, DOCS);
    const { handler, saved } = tracking([owner]);

    await handler.closed(WORKSPACE, API, CLOSED_AT, false, CLOSED_AT);

    expect(saved[0]?.stationId.equals(owner.stationId)).toBe(true);
    expect(saved[0]?.moveHeldTo).toEqual(owner.moveHeldTo);

    const { handler: last, saved: moved } = tracking(
      saved,
      sendingClosesTo(stationIdOf('code-review')),
    );

    await last.closed(WORKSPACE, DOCS, CLOSED_AT, false, CLOSED_AT);

    expect(moved[0]?.stationId).toEqual(owner.moveHeldTo);
    expect(moved[0]?.moveHeldTo).toBeNull();
    expect(moved[0]?.currentRunId?.value).toBe('run_9');
  });

  it('makes no move that waited when the line leads the last close elsewhere, and leaves it to the happening', async () => {
    const owner = holding('completed', API, DOCS);
    const { handler, saved } = tracking([owner]);

    await handler.closed(WORKSPACE, API, CLOSED_AT, true, CLOSED_AT);

    const { handler: last, saved: kept } = tracking(saved);

    await last.closed(WORKSPACE, DOCS, CLOSED_AT, false, CLOSED_AT);

    expect(kept[0]?.stationId).toEqual(owner.stationId);
    expect(kept[0]?.moveHeldTo).toBeNull();
  });

  it('asks a person when a merge the line has no rule for is the last to be recorded, and the last close keeps the task here', async () => {
    const owner = owning(API, DOCS);
    const told = Task.rehydrate({
      ...owner,
      ownedPullRequests: [
        OwnedPullRequest.of(API, NOW),
        OwnedPullRequest.of(DOCS, NOW).routedClose({
          merged: false,
          at: CLOSED_AT,
        }),
      ],
    });
    const { handler, saved } = tracking(
      [told],
      sendingClosesTo(owner.stationId),
    );

    await handler.closed(WORKSPACE, API, CLOSED_AT, true, CLOSED_AT);

    expect(saved[0]?.stationId).toEqual(owner.stationId);
    expect(saved[0]?.awaitingReview).toBe(true);
  });

  it('records the close on the task that owns the pull request, at the time GitHub closed it, and whether it merged', async () => {
    const owner = owning(API, DOCS);
    const { handler, saved } = tracking([owner]);

    await handler.closed(WORKSPACE, API, CLOSED_AT, true, CLOSED_AT);

    expect(saved).toHaveLength(1);
    expect(saved[0]?.openPullRequests).toEqual([DOCS]);
    expect(
      saved[0]?.ownedPullRequests
        .filter((each) => each.url.equals(API))
        .map((each) => [each.closedAt, each.merged]),
    ).toEqual([[CLOSED_AT, true]]);
  });

  it('records the close on the owner after the mark of the pull request moved to another task', async () => {
    const owner = owning(API).releaseMark(Mark.pullRequest(API));
    const { handler, saved } = tracking([owner]);

    await handler.closed(WORKSPACE, API, null, false, null);

    expect(saved[0]?.id.equals(owner.id)).toBe(true);
    expect(saved[0]?.openPullRequests).toEqual([]);
  });

  it('records a reopen on the task that owns the pull request', async () => {
    const owner = owning(API).pullRequestClosed(API, NOW, NOTHING_HELD);
    const { handler, saved } = tracking([owner]);

    await handler.reopened(WORKSPACE, API, new Date(NOW.getTime() + 1));

    expect(saved[0]?.openPullRequests).toEqual([API]);
  });

  it('keeps a pull request open when its close comes after the reopen that followed it', async () => {
    const reopenedAt = new Date(NOW.getTime() + 60_000);
    const { handler: first, saved } = tracking([owning(API)]);

    await first.reopened(WORKSPACE, API, reopenedAt);

    const reopened = present(saved[0]);
    const { handler: second, saved: savedLater } = tracking([reopened]);

    await second.closed(WORKSPACE, API, NOW, false, NOW);

    expect(reopened.openPullRequests).toEqual([API]);
    expect(savedLater).toEqual([]);
  });

  it('saves nothing for a pull request no task owns, or a close already recorded', async () => {
    const closed = owning(API).pullRequestClosed(API, NOW, NOTHING_HELD);
    const { handler, saved } = tracking([closed]);

    await handler.closed(WORKSPACE, API, NOW, false, NOW);
    await handler.closed(WORKSPACE, DOCS, NOW, false, NOW);

    expect(saved).toEqual([]);
  });

  it('saves nothing for a reopening it knows of, one before the last close, or of a pull request no task owns', async () => {
    const reopened = tracking([owning(API).pullRequestReopened(API, NOW)]);
    const closed = tracking([
      owning(API).pullRequestClosed(API, NOW, NOTHING_HELD),
    ]);

    await reopened.handler.reopened(WORKSPACE, API, NOW);
    await reopened.handler.reopened(WORKSPACE, DOCS, NOW);
    await closed.handler.reopened(WORKSPACE, API, CLOSED_AT);

    expect([...reopened.saved, ...closed.saved]).toEqual([]);
  });

  describe('when a pull request opens from the branch of a task', () => {
    const closedOwner = () =>
      owning(API).pullRequestClosed(API, NOW, NOTHING_HELD);

    it('makes the open pull request the current one of the task, beside the closed one', async () => {
      const owner = closedOwner();
      const { handler, saved } = tracking([owner]);

      await handler.updated(
        WORKSPACE,
        { url: PERSONS, open: true },
        owner.branch.value,
      );

      expect(saved).toHaveLength(1);
      expect(saved[0]?.pullRequests).toEqual([API, PERSONS]);
      expect(saved[0]?.openPullRequests).toEqual([PERSONS]);
      expect(saved[0]?.pullRequestStep(Repository.of('acme/api'))).toEqual({
        kind: 'edit',
        pullRequest: PERSONS,
      });
    });

    it('gives the task the mark of the pull request, so that what happens on it reaches the task', async () => {
      const owner = closedOwner();
      const { handler, saved } = tracking([owner]);

      await handler.updated(
        WORKSPACE,
        { url: PERSONS, open: true },
        owner.branch.value,
      );

      expect(saved[0]?.holdsMark(Mark.pullRequest(PERSONS))?.since).toEqual(
        NOW,
      );
    });

    it('records the pull request in the activity of the task', async () => {
      const owner = closedOwner();
      const { handler, saved } = tracking([owner]);

      await handler.updated(
        WORKSPACE,
        { url: PERSONS, open: true },
        owner.branch.value,
      );

      const { notes } = present(saved[0]);
      const added = itemAt(notes, notes.length - 1);
      expect(added?.voice.isWorld).toBe(true);
      expect(added?.at).toEqual(NOW);
      expect(added?.body.value).toBe(
        'Pull request https://github.com/acme/api/pull/8 is open from the branch of this task. It is now the pull request of the task.',
      );
      expect(saved[0]?.finished).toBe(owner.finished);
      expect(
        saved[0]
          ?.pullEvents()
          .filter((each) => each.kind === 'task.pull-request-opened'),
      ).toMatchObject([{ url: PERSONS, teamId: line.teamId }]);
    });

    it('saves nothing for a pull request the task has, such as its own one reopened', async () => {
      const owner = closedOwner();
      const { handler, saved } = tracking([owner]);

      await handler.updated(
        WORKSPACE,
        { url: API, open: true },
        owner.branch.value,
      );

      expect(saved).toEqual([]);
    });

    it('saves nothing for a pull request in a repository that the line of the task does not name', async () => {
      const owner = closedOwner();
      const { handler, saved } = tracking([owner]);

      await handler.updated(
        WORKSPACE,
        { url: DOCS, open: true },
        owner.branch.value,
      );

      expect(saved).toEqual([]);
    });

    it('saves nothing for a pull request from the branch that is not open', async () => {
      const owner = closedOwner();
      const { handler, saved } = tracking([owner]);

      await handler.updated(
        WORKSPACE,
        { url: PERSONS, open: false },
        owner.branch.value,
      );

      expect(saved).toEqual([]);
    });

    it('saves nothing for a task that reviews a pull request, as it opens none', async () => {
      const reviewing = owning().reviews(DOCS, { outside: false }, line, NOW);
      const { handler, saved } = tracking([reviewing]);

      await handler.updated(
        WORKSPACE,
        { url: PERSONS, open: true },
        reviewing.branch.value,
      );

      expect(saved).toEqual([]);
    });

    it('saves nothing for a pull request whose branch it is not told', async () => {
      const { handler, saved } = tracking([closedOwner()]);

      await handler.updated(WORKSPACE, { url: PERSONS, open: true }, null);

      expect(saved).toEqual([]);
    });

    it('saves nothing for a branch that no task works on', async () => {
      const { handler, saved } = tracking([closedOwner()]);

      await handler.updated(
        WORKSPACE,
        { url: PERSONS, open: true },
        'feat/somebody-else',
      );

      expect(saved).toEqual([]);
    });
  });
});
