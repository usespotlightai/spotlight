import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  InboxRequest,
  type InboxRequestVisibility,
} from '@work/domain/aggregates/inbox-request.aggregate';
import { InboxRequestAsksChanged } from '@work/domain/events/inbox-request-asks-changed.event';
import { InboxRequestOpened } from '@work/domain/events/inbox-request-opened.event';
import { InboxRequestReopened } from '@work/domain/events/inbox-request-reopened.event';
import { InboxRequestResolved } from '@work/domain/events/inbox-request-resolved.event';
import { InvalidInboxRequestError } from '@work/domain/exceptions/invalid-inbox-request.error';
import { InboxRequestAsks } from '@work/domain/value-objects/inbox-request-asks.vo';
import { inboxRequestForm } from '@work/domain/value-objects/inbox-request-form';
import { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';
import { InboxRequestRead } from '@work/domain/value-objects/inbox-request-read.vo';
import { InboxRequestSubject } from '@work/domain/value-objects/inbox-request-subject.vo';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-27T10:00:00.000Z');
const LATER = new Date('2026-09-27T11:00:00.000Z');
const ADA = UserId.of('user_ada');
const BEA = UserId.of('user_bea');
const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});
const ADMIN = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: false,
});
const SEES = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: false,
  memberOfTeam: false,
});
const OUTSIDE = TeamStanding.outside();

const created = (change: { form?: string; about?: string } = {}) =>
  InboxRequest.create({
    id: InboxRequestId.of('request_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    taskId: TaskId.of('task_1'),
    form: inboxRequestForm(change.form ?? 'memories'),
    about: InboxRequestSubject.of(change.about ?? ' run_1 '),
    now: NOW,
  });

describe('InboxRequest', () => {
  it('is created open and unread, about what it names', () => {
    const inboxRequest = created();

    expect(inboxRequest.open).toBe(true);
    expect(inboxRequest.unreadBy(ADA)).toBe(true);
    expect(inboxRequest.about.value).toBe('run_1');
  });

  it('rejects a form it does not know, or nothing to be about', () => {
    expect(() => created({ form: 'gossip' })).toThrow(InvalidInboxRequestError);
    expect(() => created({ about: '  ' })).toThrow(InvalidInboxRequestError);
  });

  it('resolves once, and stays resolved', () => {
    const resolved = created().resolve(LATER);

    expect(resolved.open).toBe(false);
    expect(resolved.resolvedAt).toEqual(LATER);
    expect(resolved.resolve(NOW)).toBe(resolved);
  });

  it('counts the questions it still asks while it is open, one to begin with', () => {
    const asking = created();
    const fewer = asking
      .stillAsks(InboxRequestAsks.of(3))
      .stillAsks(InboxRequestAsks.of(2));

    expect(asking.asks.value).toBe(1);
    expect(fewer.asks.value).toBe(2);
    expect(fewer.unreadBy(ADA)).toBe(true);

    const resolved = fewer.resolve(LATER);

    expect(resolved.stillAsks(InboxRequestAsks.of(5))).toBe(resolved);
  });

  it('says so when the number of questions changes, and only then', () => {
    const asking = created();
    asking.pullEvents();

    expect(asking.stillAsks(InboxRequestAsks.ONE)).toBe(asking);
    expect(
      asking
        .stillAsks(InboxRequestAsks.of(2))
        .pullEvents()
        .map((each) => each.kind),
    ).toEqual(['inbox-request.asks-changed']);
  });

  it('asks again: counts while open, reopens what settled, and keeps a person’s resolve until it asks more than it showed', () => {
    const asking = created().stillAsks(InboxRequestAsks.of(2));
    const settled = asking.resolve(LATER);
    const muted = asking.resolve(LATER, true);

    expect(
      asking.asksAgain(InboxRequestAsks.of(3), NOW, LATER).asks.value,
    ).toBe(3);
    expect(settled.asksAgain(InboxRequestAsks.ONE, NOW, LATER).open).toBe(true);
    expect(muted.asksAgain(InboxRequestAsks.of(2), NOW, LATER)).toBe(muted);

    const askedMore = muted.asksAgain(InboxRequestAsks.of(3), NOW, LATER);

    expect(askedMore.open).toBe(true);
    expect(askedMore.asks.value).toBe(3);
  });

  it('comes back after a person closed it for a question made since, even where it asks fewer', () => {
    const closed = created()
      .stillAsks(InboxRequestAsks.of(3))
      .readBy(ADA, NOW)
      .resolve(LATER, true);
    const since = new Date(LATER.getTime() + 1);
    const back = closed.asksAgain(InboxRequestAsks.of(2), since, since);

    expect(closed.asksAgain(InboxRequestAsks.of(2), LATER, since)).toBe(closed);
    expect(back.open).toBe(true);
    expect(back.asks.value).toBe(2);
    expect(back.unreadBy(ADA)).toBe(true);
  });

  it('becomes unread, while open, for whoever read it before the newest question was made', () => {
    const since = new Date(LATER.getTime() + 1);
    const read = created().readBy(ADA, NOW).readBy(BEA, since);
    read.pullEvents();
    const asked = read.asksAgain(
      InboxRequestAsks.of(2),
      since,
      new Date(since.getTime() + 1),
    );

    expect(asked.unreadBy(ADA)).toBe(true);
    expect(asked.unreadBy(BEA)).toBe(false);
    expect(asked.openedAt).toEqual(since);
    expect(asked.createdAt).toEqual(NOW);
    expect(asked.pullEvents()).toEqual([
      new InboxRequestReopened(
        asked.id,
        asked.workspaceId,
        asked.taskId,
        since,
      ),
      new InboxRequestAsksChanged(asked.id, asked.workspaceId, asked.taskId),
    ]);
    expect(InboxRequest.rehydrate(asked).openedAt).toEqual(since);
  });

  describe('where another server has another clock', () => {
    const stored = (request: InboxRequest) => InboxRequest.rehydrate(request);
    const before = (at: Date) => new Date(at.getTime() - 1_000);
    const AHEAD = new Date(LATER.getTime() + 1_000);

    it('can be read, closed and opened again by a server that is behind, and loads each time', () => {
      const read = stored(created().readBy(ADA, before(NOW)));
      const closed = stored(read.resolve(before(NOW), true));
      const back = stored(closed.reopen(before(NOW)));

      expect(read.unreadBy(ADA)).toBe(false);
      expect(closed.resolvedAt).toEqual(NOW);
      expect(closed.pullEvents()).toEqual([]);
      expect(back.openedAt).toEqual(NOW);
      expect(back.unreadBy(ADA)).toBe(true);
    });

    it('opens as it is created, though its newest question was made before', () => {
      const opened = InboxRequest.create({
        ...created(),
        newestAt: before(NOW),
        now: NOW,
      });

      expect(opened.openedAt).toEqual(NOW);
    });

    it('tells the times it is stored with, not those of the clock', () => {
      const opened = InboxRequest.create({
        ...created(),
        newestAt: LATER,
        now: NOW,
      });
      const about = [
        opened.id,
        opened.workspaceId,
        opened.taskId,
        LATER,
      ] as const;
      const closed = opened.resolve(NOW);

      expect(opened.pullEvents()).toEqual([new InboxRequestOpened(...about)]);
      expect(closed.pullEvents()).toEqual([new InboxRequestResolved(...about)]);
      expect(closed.reopen(NOW).pullEvents()).toEqual([
        new InboxRequestReopened(...about),
      ]);
    });

    it('is unread and announced once for a question stamped ahead, whatever comes after it was read', () => {
      const asks = (request: InboxRequest, count: number) =>
        stored(
          request.asksAgain(InboxRequestAsks.of(count), AHEAD, LATER),
        ).readBy(ADA, LATER);
      const opened = InboxRequest.create({
        ...created(),
        newestAt: AHEAD,
        now: LATER,
      });

      for (const read of [
        // The question came on an item that was read, on none, and on one that was closed.
        asks(created().readBy(ADA, NOW), 2),
        stored(opened).readBy(ADA, LATER),
        asks(created().resolve(NOW, true), 2),
      ]) {
        expect(read.openedAt).toEqual(AHEAD);
        expect(read.unreadBy(ADA)).toBe(false);
        // Dismissed, restored, and told twice.
        for (const count of [1, 2, 2]) {
          const told = read.asksAgain(InboxRequestAsks.of(count), AHEAD, LATER);

          expect(told.unreadBy(ADA)).toBe(false);
          expect(told.openedAt).toEqual(AHEAD);
        }
        const closed = stored(read.resolve(LATER, true));

        expect(closed.asksAgain(read.asks, AHEAD, LATER)).toBe(closed);
      }
    });
  });

  it('becomes unread for a new question also where another one was decided, so that it asks as many as before', () => {
    const read = created().readBy(ADA, NOW);

    expect(
      read.asksAgain(InboxRequestAsks.ONE, LATER, LATER).unreadBy(ADA),
    ).toBe(true);
  });

  it('stays read where no question is newer than the read, however many it asks', () => {
    const read = created().stillAsks(InboxRequestAsks.of(3)).readBy(ADA, LATER);

    for (const asks of [2, 3, 4]) {
      const asked = read.asksAgain(InboxRequestAsks.of(asks), LATER, LATER);

      expect(asked.unreadBy(ADA)).toBe(false);
      expect(asked.openedAt).toEqual(NOW);
    }
  });

  it('counts as opened when it was where nobody read it, so that it is not announced again', () => {
    const asked = created().asksAgain(InboxRequestAsks.of(2), LATER, LATER);

    expect(asked.openedAt).toEqual(NOW);
    expect(asked.pullEvents().map((each) => each.kind)).toEqual([
      'inbox-request.opened',
      'inbox-request.asks-changed',
    ]);
  });

  it('rejects asking no question at all', () => {
    expect(() => InboxRequestAsks.of(0)).toThrow(InvalidInboxRequestError);
    expect(() => InboxRequestAsks.of(1.5)).toThrow(InvalidInboxRequestError);
  });

  it('settles: resolves while open, and forgets a person’s resolve once nothing is left to ask', () => {
    const open = created();
    const byAPerson = open.resolve(NOW, true);

    expect(open.settled(LATER).open).toBe(false);
    expect(byAPerson.settled(LATER).resolvedByAPerson).toBe(false);
    expect(byAPerson.settled(LATER).open).toBe(false);
    expect(open.settled(LATER).settled(LATER).resolvedByAPerson).toBe(false);
  });

  it('remembers whether a person resolved it, until it reopens', () => {
    const settled = created().resolve(LATER);
    const byAPerson = created().resolve(LATER, true);

    expect(settled.resolvedByAPerson).toBe(false);
    expect(byAPerson.resolvedByAPerson).toBe(true);
    expect(byAPerson.reopen(LATER).resolvedByAPerson).toBe(false);
  });

  it('reopens with its task’s item only where a person resolved it', () => {
    const acts = TeamStanding.of({
      seesTeam: true,
      actsOnTeam: true,
      memberOfTeam: true,
    });

    expect(
      InboxRequest.reopensWithItem(acts, { at: LATER, byAPerson: true }),
    ).toBe(true);
    expect(
      InboxRequest.reopensWithItem(acts, { at: LATER, byAPerson: false }),
    ).toBe(false);
    expect(
      InboxRequest.reopensWithItem(TeamStanding.outside(), {
        at: LATER,
        byAPerson: true,
      }),
    ).toBe(false);
  });

  it('reopens unread once resolved, opened again but created when it was, and leaves an open inbox request as it is', () => {
    const resolved = created().readBy(ADA, NOW).resolve(NOW);

    const reopened = resolved.reopen(LATER);

    expect(reopened.open).toBe(true);
    expect(reopened.openedAt).toEqual(LATER);
    expect(reopened.createdAt).toEqual(resolved.createdAt);
    expect(reopened.unreadBy(ADA)).toBe(true);
    expect(reopened.reopen(LATER)).toBe(reopened);
  });

  it('records nothing of a reopening resolved before it was published', () => {
    const resolvedAgain = created()
      .resolve(NOW)
      .reopen(LATER)
      .resolve(LATER)
      .pullEvents()
      .map((each) => each.kind);

    expect(resolvedAgain).not.toContain('inbox-request.reopened');
  });

  it('records that it opened, and that it reopened', () => {
    expect(
      created()
        .pullEvents()
        .map((each) => each.kind),
    ).toEqual(['inbox-request.opened']);
    expect(
      created()
        .resolve(NOW)
        .reopen(LATER)
        .pullEvents()
        .map((each) => each.kind),
    ).toEqual(['inbox-request.resolved', 'inbox-request.reopened']);
  });

  it('is read by each person for themselves, once', () => {
    const read = created().readBy(ADA, LATER);

    expect(read.unreadBy(ADA)).toBe(false);
    expect(read.unreadBy(BEA)).toBe(true);
    expect(read.readBy(ADA, NOW)).toBe(read);
    expect(read.readBy(BEA, NOW).reads.map((each) => each.by.value)).toEqual([
      'user_ada',
      'user_bea',
    ]);
  });

  it('counts as read for everyone once resolved, as the inbox shows it', () => {
    const resolved = created().resolve(NOW);

    expect(resolved.unreadBy(BEA)).toBe(false);
    expect(
      InboxRequest.unread({ readAt: null, resolvedAt: resolved.resolvedAt }),
    ).toBe(false);
    expect(InboxRequest.unread({ readAt: null, resolvedAt: null })).toBe(true);
  });

  describe('rehydrating', () => {
    const rehydrated = (reads: InboxRequestRead[]) =>
      InboxRequest.rehydrate({
        id: InboxRequestId.of('request_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        taskId: TaskId.of('task_1'),
        form: 'memories',
        about: InboxRequestSubject.of('run_1'),
        asks: InboxRequestAsks.ONE,
        createdAt: NOW,
        openedAt: LATER,
        reads,
        resolvedAt: null,
        resolvedByAPerson: false,
        version: 1,
      });

    it('rejects a read before it was opened', () => {
      expect(() =>
        rehydrated([InboxRequestRead.of({ by: ADA, at: NOW })]),
      ).toThrow(InconsistentStateError);
    });

    it('rejects being opened before it was created', () => {
      expect(() =>
        InboxRequest.rehydrate({
          id: InboxRequestId.of('request_1'),
          workspaceId: WorkspaceId.of('ws_1'),
          taskId: TaskId.of('task_1'),
          form: 'memories',
          about: InboxRequestSubject.of('run_1'),
          asks: InboxRequestAsks.ONE,
          createdAt: LATER,
          openedAt: NOW,
          reads: [],
          resolvedAt: null,
          resolvedByAPerson: false,
          version: 1,
        }),
      ).toThrow(InconsistentStateError);
    });

    it('rejects two reads by one person', () => {
      expect(() =>
        rehydrated([
          InboxRequestRead.of({ by: ADA, at: LATER }),
          InboxRequestRead.of({ by: ADA, at: LATER }),
        ]),
      ).toThrow(InconsistentStateError);
    });
  });

  describe('who sees it', () => {
    const attending = (
      change: Partial<Omit<InboxRequestVisibility, 'team'>>,
      team: TeamStanding = MEMBER,
      actors: TeamActors = TeamActors.of([ADA, BEA]),
    ) =>
      InboxRequest.visibleTo({
        form: 'memories',
        viewer: BEA,
        assignee: null,
        team,
        actors,
        ...change,
      });

    it('is the task’s assignee, and nobody else, while the task has one', () => {
      expect(attending({ viewer: ADA, assignee: ADA })).toBe(true);
      expect(attending({ viewer: BEA, assignee: ADA })).toBe(false);
    });

    it('is anyone who sees the task’s team while its assignee cannot act on the team', () => {
      const without = TeamActors.of([BEA]);

      expect(attending({ assignee: ADA }, MEMBER, without)).toBe(true);
      expect(attending({ assignee: ADA }, SEES, without)).toBe(true);
      expect(attending({ viewer: ADA, assignee: ADA }, SEES, without)).toBe(
        true,
      );
      expect(attending({ viewer: ADA, assignee: ADA }, OUTSIDE, without)).toBe(
        false,
      );
    });

    it('is anyone who sees the task’s team while nobody is assigned, whether or not they read the team’s insights', () => {
      expect(attending({}, SEES)).toBe(true);
      expect(attending({}, OUTSIDE)).toBe(false);
    });

    it('creates an alert for everyone who acts on the team, whoever the task is assigned to', () => {
      expect(attending({ form: 'alert' }, ADMIN)).toBe(true);
      expect(attending({ form: 'alert', viewer: BEA, assignee: ADA })).toBe(
        true,
      );
      expect(attending({ form: 'alert' }, SEES)).toBe(false);
      expect(
        attending({ form: 'alert', viewer: ADA, assignee: ADA }, SEES),
      ).toBe(false);
    });

    it('needs only the access its form requires', () => {
      expect(InboxRequest.requiredAccess('memories')).toBe('seesTasks');
      expect(InboxRequest.requiredAccess('alert')).toBe('actsOnTasks');
    });
  });

  describe('how it reaches a person', () => {
    const seen = (
      assignee: UserId | null,
      team: TeamStanding,
      actors: TeamActors = TeamActors.of([ADA, BEA]),
    ) =>
      InboxRequest.standingOf({
        form: 'memories',
        viewer: ADA,
        assignee,
        team,
        actors,
      });

    it('reaches its assignee as the assignee', () => {
      expect(seen(ADA, MEMBER)).toBe('assignee');
      expect(seen(ADA, ADMIN)).toBe('assignee');
    });

    it('reaches a member of the team while its assignee cannot act on the team', () => {
      expect(seen(BEA, MEMBER, TeamActors.of([ADA]))).toBe('team');
      expect(seen(BEA, ADMIN, TeamActors.of([ADA]))).toBeNull();
    });

    it('does not reach an assignee who can no longer act on the team', () => {
      expect(seen(ADA, SEES, TeamActors.of([BEA]))).toBeNull();
    });

    it('reaches a member of the team while nobody is the assignee', () => {
      expect(seen(null, MEMBER)).toBe('team');
    });

    it('reaches a workspace admin who is not on the team as neither, like a question with no assignee', () => {
      expect(seen(null, ADMIN)).toBeNull();
    });

    it('reaches a person who only sees the team as neither', () => {
      expect(seen(null, SEES)).toBeNull();
    });

    it('reaches every person who acts on the team with an alert while nobody is the assignee, a workspace admin too', () => {
      const alerted = (team: TeamStanding) =>
        InboxRequest.standingOf({
          form: 'alert',
          viewer: ADA,
          assignee: null,
          team,
          actors: TeamActors.of([ADA]),
        });

      expect(alerted(MEMBER)).toBe('team');
      expect(alerted(ADMIN)).toBe('team');
      expect(alerted(SEES)).toBeNull();
    });

    it('reaches nobody else as the assignee or the team', () => {
      expect(seen(BEA, MEMBER)).toBeNull();
    });
  });

  describe('who can resolve or reopen it', () => {
    const ACTS = TeamStanding.of({
      seesTeam: true,
      actsOnTeam: true,
      memberOfTeam: true,
    });
    const SEES = TeamStanding.of({
      seesTeam: true,
      actsOnTeam: false,
      memberOfTeam: false,
    });

    it('lets a person who acts on the team resolve it while it is open', () => {
      expect(InboxRequest.resolvableBy(ACTS, null)).toBe(true);
      expect(InboxRequest.resolvableBy(ACTS, NOW)).toBe(false);
    });

    it('lets a person who acts on the team reopen it once it is resolved', () => {
      expect(InboxRequest.reopenableBy(ACTS, NOW)).toBe(true);
      expect(InboxRequest.reopenableBy(ACTS, null)).toBe(false);
    });

    it('lets nobody resolve or reopen it who only sees the team', () => {
      expect(InboxRequest.resolvableBy(SEES, null)).toBe(false);
      expect(InboxRequest.reopenableBy(SEES, NOW)).toBe(false);
    });
  });
});
