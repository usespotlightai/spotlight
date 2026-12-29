import { ArrivalLedger } from '@notifications/domain/aggregates/arrival-ledger.aggregate';
import { ItemArrived } from '@notifications/domain/events/item-arrived.event';
import type { InboxSighting } from '@notifications/domain/value-objects/inbox-sighting.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-08T10:00:00.000Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

const SAM = UserId.of('user_1');
const ADA = UserId.of('user_2');

const sighting = (
  itemId: string,
  askedAt: Date,
  person = SAM,
  asks = true,
  opened = false,
): InboxSighting => ({
  person,
  teamId: TeamId.of('team_1'),
  itemId,
  kind: 'task',
  title: `Item ${itemId}`,
  summary: null,
  asks,
  opened,
  openedAt: null,
  askedAt,
  toldAt: askedAt,
  movedAt: askedAt,
  standsIn: false,
});

// As its table stores it: each write counts its version up.
const stored = (ledger: ArrivalLedger): ArrivalLedger =>
  ArrivalLedger.rehydrate({
    workspaceId: ledger.workspaceId,
    watching: ledger.watching,
    announced: ledger.announced,
    sightedAt: ledger.sightedAt,
    sightedFrom: ledger.sightedFrom,
    recount: ledger.recount,
    version: ledger.version + 1,
  });

const read = (
  ledger: ArrivalLedger,
  readAt: Date,
  sightings: InboxSighting[],
  people = [SAM, ADA],
  teams = ['team_1'],
  admins: readonly UserId[] = [],
  before: ArrivalLedger | null = null,
) => {
  const latest = stored(ledger);

  return latest.sighted({
    people: people.map((person) => ({
      person,
      teams: teams.map((team) => TeamId.of(team)),
      seesWorkspace: admins.some((each) => each.equals(person)),
    })),
    sightings,
    readFrom: before?.version ?? latest.version,
    readAt,
  });
};

const arrivedIn = (ledger: ArrivalLedger) =>
  ledger.pullEvents().map((each) => {
    if (!(each instanceof ItemArrived)) {
      throw new Error(`expected only arrivals, got ${each.kind}`);
    }

    return `${each.person.value} ${each.itemId}`;
  });

const watched = () => {
  const ledger = read(ArrivalLedger.start(WorkspaceId.of('ws_1')), at(0), []);
  ledger.pullEvents();

  return ledger;
};

describe('ArrivalLedger', () => {
  it('takes a silent baseline of a person it sees for the first time, except items that just came in', () => {
    const first = read(ArrivalLedger.start(WorkspaceId.of('ws_1')), at(0), [
      sighting('old', at(-30)),
      sighting('new', at(-1)),
    ]);

    expect(arrivedIn(first)).toEqual(['user_1 new']);
  });

  it('announces any new item to a person it already ledgers, however old the item is', () => {
    const moved = read(watched(), at(1), [sighting('reassigned', at(-120))]);

    expect(arrivedIn(moved)).toEqual(['user_1 reassigned']);
  });

  it('stays silent about an old item that asks a person only because its assignee cannot act', () => {
    const fallen = { ...sighting('a', at(-120)), standsIn: true };
    const first = read(watched(), at(1), [fallen]);

    expect(arrivedIn(first)).toEqual([]);
    expect(arrivedIn(read(first, at(2), [fallen]))).toEqual([]);
  });

  it('announces such an item to whoever is given its task, however old it is', () => {
    const fallen = { ...sighting('a', at(-120)), standsIn: true };
    const first = read(watched(), at(1), [fallen]);

    expect(first.announced).toEqual([]);
    expect(
      arrivedIn(read(first, at(2), [{ ...fallen, standsIn: false }])),
    ).toEqual(['user_1 a']);
  });

  it('announces such an item once, though its task is given to a person who was told', () => {
    const fallen = { ...sighting('a', at(-1)), standsIn: true };
    const first = read(watched(), at(1), [fallen]);
    const later = read(first, at(30), [fallen]);
    later.pullEvents();

    expect(
      arrivedIn(read(later, at(31), [{ ...fallen, standsIn: false }])),
    ).toEqual([]);
  });

  it('announces such an item when it asked a moment ago, or asks again', () => {
    const fallen = { ...sighting('a', at(-1)), standsIn: true };
    const old = { ...sighting('b', at(-120)), standsIn: true };
    const first = read(watched(), at(1), [fallen, old]);

    expect(arrivedIn(first)).toEqual(['user_1 a']);
    expect(
      arrivedIn(
        read(first, at(3), [fallen, { ...old, askedAt: at(2), toldAt: at(2) }]),
      ),
    ).toEqual(['user_1 b']);
  });

  it('announces an item once, however often it is read', () => {
    const once = read(watched(), at(1), [sighting('a', at(0))]);
    once.pullEvents();

    expect(arrivedIn(read(once, at(2), [sighting('a', at(0))]))).toEqual([]);
  });

  it('announces an item again when it asks again', () => {
    const once = read(watched(), at(1), [sighting('a', at(0))]);
    once.pullEvents();

    expect(arrivedIn(read(once, at(5), [sighting('a', at(4))]))).toEqual([
      'user_1 a',
    ]);
  });

  it('does not announce an item that asks the person nothing', () => {
    expect(
      arrivedIn(read(watched(), at(1), [sighting('a', at(0), SAM, false)])),
    ).toEqual([]);
  });

  it('ignores a count that began before the one it already took, whatever its clock says', () => {
    const before = watched();
    const latest = read(before, at(5), [sighting('x', at(4))]);
    latest.pullEvents();

    const stale = read(latest, at(9), [], [SAM, ADA], ['team_1'], [], before);

    expect(stale.announced).toEqual(latest.announced);
    expect(arrivedIn(read(stale, at(6), [sighting('x', at(4))]))).toEqual([]);
  });

  it('ignores a second count that began from the same version', () => {
    const began = stored(watched());
    const counted = read(
      began,
      at(1),
      [sighting('a', NOW)],
      [SAM],
      ['team_1'],
      [],
      began,
    );
    const again = read(counted, at(2), [], [SAM], ['team_1'], [], began);

    expect(again.announced).toEqual(counted.announced);
  });

  it('takes a count that began later on a server whose clock is behind', () => {
    const latest = read(watched(), at(5), []);

    expect(arrivedIn(read(latest, at(3), [sighting('x', at(3))]))).toEqual([
      'user_1 x',
    ]);
  });

  it('announces an item that asks again on a server whose clock is behind', () => {
    const once = read(watched(), at(5), [sighting('a', at(4))]);
    once.pullEvents();

    expect(arrivedIn(read(once, at(6), [sighting('a', at(3))]))).toEqual([
      'user_1 a',
    ]);
  });

  it('announces such an item also after a count that noted only when it asked', () => {
    const old = ArrivalLedger.rehydrate({
      workspaceId: WorkspaceId.of('ws_1'),
      watching: ['user_1/team_1'],
      announced: [
        {
          person: 'user_1',
          itemId: 'a',
          askedAt: at(4),
          toldAt: null,
          movedAt: at(4),
          opened: false,
        },
      ],
      sightedAt: at(5),
      sightedFrom: 6,
      recount: null,
      version: 7,
    });

    expect(arrivedIn(read(old, at(6), [sighting('a', at(3))]))).toEqual([
      'user_1 a',
    ]);
    expect(arrivedIn(read(old, at(6), [sighting('a', at(4))]))).toEqual([]);
  });

  it('announces only later questions on what a count without a version announced', () => {
    const old = ArrivalLedger.rehydrate({
      workspaceId: WorkspaceId.of('ws_1'),
      watching: ['user_1/team_1'],
      announced: [
        {
          person: 'user_1',
          itemId: 'a',
          askedAt: null,
          toldAt: null,
          movedAt: at(4),
          opened: false,
        },
        {
          person: 'user_1',
          itemId: 'b',
          askedAt: null,
          toldAt: null,
          movedAt: at(4),
          opened: false,
        },
      ],
      sightedAt: at(5),
      sightedFrom: null,
      recount: null,
      version: 7,
    });

    expect(
      arrivedIn(read(old, at(6), [sighting('a', at(3)), sighting('b', at(5))])),
    ).toEqual(['user_1 b']);
  });

  it('announces a question that a colleague opened before it was counted, once', () => {
    const opened = sighting('a', at(0), SAM, true, true);
    const once = read(watched(), at(1), [opened]);

    expect(arrivedIn(once)).toEqual(['user_1 a']);
    expect(arrivedIn(read(once, at(2), [opened]))).toEqual([]);
  });

  it('says nothing more when a colleague opens what it announced', () => {
    const once = read(watched(), at(1), [sighting('a', at(0))]);
    once.pullEvents();

    expect(
      arrivedIn(read(once, at(2), [sighting('a', at(0), SAM, true, true)])),
    ).toEqual([]);
  });

  it('announces a failure again that comes back after somebody opened it', () => {
    const once = read(watched(), at(1), [
      sighting('a', at(0), SAM, true, true),
    ]);
    once.pullEvents();

    expect(arrivedIn(read(once, at(2), [sighting('a', at(0))]))).toEqual([
      'user_1 a',
    ]);
  });

  describe('of a failure below a question', () => {
    const question = (over: Partial<InboxSighting> = {}): InboxSighting => ({
      ...sighting('a', at(0)),
      ...over,
    });
    const failed = question({ toldAt: at(3), movedAt: at(3) });

    it.each([
      ['nobody had opened', question()],
      ['somebody had opened', question({ opened: true, openedAt: at(1) })],
    ])('announces it once, below a question that %s', (_what, before) => {
      const once = read(watched(), at(2), [before]);
      once.pullEvents();
      const next = read(once, at(4), [failed]);
      const [arrival] = next.pullEvents();

      expect(arrival).toMatchObject({ itemId: 'a', askedAt: at(3) });
      expect(arrivedIn(read(next, at(5), [failed]))).toEqual([]);
    });

    it('announces it to the team that stands in for the assignee of an old question', () => {
      const old = question({ askedAt: at(-120), standsIn: true });
      const before = read(watched(), at(1), [{ ...old, toldAt: at(-120) }]);

      expect(arrivedIn(before)).toEqual([]);
      expect(
        arrivedIn(read(before, at(4), [{ ...old, toldAt: at(3) }])),
      ).toEqual(['user_1 a']);
    });

    // As a server of before this time was noted leaves it: it may have counted the failure or not.
    it.each([
      ['had moved by then', at(3), []],
      ['had not moved since', at(0), ['user_1 a']],
    ])(
      'says after a count that did not note it only what is newer: the question %s',
      (_what, movedAt, expected) => {
        const old = ArrivalLedger.rehydrate({
          workspaceId: WorkspaceId.of('ws_1'),
          watching: ['user_1/team_1'],
          announced: [
            {
              person: 'user_1',
              itemId: 'a',
              askedAt: at(0),
              toldAt: null,
              movedAt,
              opened: false,
            },
          ],
          sightedAt: at(3),
          sightedFrom: 6,
          recount: null,
          version: 7,
        });

        expect(arrivedIn(read(old, at(4), [failed]))).toEqual(expected);
      },
    );
  });

  it('stays silent about what was opened long before a count that noted no version', () => {
    const old = ArrivalLedger.rehydrate({
      workspaceId: WorkspaceId.of('ws_1'),
      watching: ['user_1/team_1'],
      announced: [],
      sightedAt: at(5),
      sightedFrom: null,
      recount: null,
      version: 7,
    });
    const next = read(old, at(6), [
      sighting('opened', at(-20), SAM, true, true),
      sighting('opened since', at(4), SAM, true, true),
      sighting('unopened', at(-20)),
    ]);

    expect(arrivedIn(next)).toEqual(['user_1 opened since', 'user_1 unopened']);
    expect(
      arrivedIn(
        read(next, at(7), [sighting('opened', at(-20), SAM, true, true)]),
      ),
    ).toEqual([]);
  });

  it('announces a failure of just before a count that noted no version, though somebody opened it by then', () => {
    const old = ArrivalLedger.rehydrate({
      workspaceId: WorkspaceId.of('ws_1'),
      watching: ['user_1/team_1'],
      announced: [],
      sightedAt: at(5),
      sightedFrom: null,
      recount: null,
      version: 7,
    });
    const opened = { ...sighting('a', at(-20)), opened: true, openedAt: at(4) };

    expect(arrivedIn(read(old, at(6), [{ ...opened, toldAt: at(3) }]))).toEqual(
      ['user_1 a'],
    );
    expect(arrivedIn(read(old, at(6), [opened]))).toEqual([]);
  });

  it('announces what was opened after a count that noted no version to whoever is given it', () => {
    const old = ArrivalLedger.rehydrate({
      workspaceId: WorkspaceId.of('ws_1'),
      watching: ['user_1/team_1', 'user_2/team_1'],
      announced: [
        {
          person: 'user_2',
          itemId: 'a',
          askedAt: null,
          toldAt: null,
          movedAt: at(0),
          opened: false,
        },
      ],
      sightedAt: at(15),
      sightedFrom: null,
      recount: null,
      version: 7,
    });
    const givenTo = (openedAt: Date) => [
      { ...sighting('a', at(0), SAM, true, true), openedAt },
    ];

    expect(arrivedIn(read(old, at(18), givenTo(at(16))))).toEqual(['user_1 a']);
    expect(arrivedIn(read(old, at(18), givenTo(at(14))))).toEqual([]);
  });

  it('counts once more when a count that noted no version was stored meanwhile', () => {
    const countedByAnOlderServer = ArrivalLedger.rehydrate({
      workspaceId: WorkspaceId.of('ws_1'),
      watching: ['user_1/team_1'],
      announced: [],
      sightedAt: at(5),
      sightedFrom: null,
      recount: null,
      version: 7,
    });
    const settledSince = [sighting('settled since', at(3))];
    const overtaken = read(
      countedByAnOlderServer,
      at(4),
      settledSince,
      [SAM],
      ['team_1'],
      [],
      watched(),
    );

    expect(arrivedIn(overtaken)).toEqual([]);
    expect(overtaken.hasPendingJob).toBe(true);
    expect(arrivedIn(read(overtaken, at(4), settledSince, [SAM]))).toEqual([
      'user_1 settled since',
    ]);
  });

  it('announces one item to each person who sees it', () => {
    expect(
      arrivedIn(
        read(watched(), at(1), [
          sighting('a', at(0), SAM),
          sighting('a', at(0), ADA),
        ]),
      ),
    ).toEqual(['user_1 a', 'user_2 a']);
  });

  it('waits without spending the recount it leased', () => {
    const waiting = watched()
      .recountRequested(at(2))
      .leaseJob(at(2))
      .waitJob(at(3));

    expect(waiting.recount).toMatchObject({ attempts: 0, waitingSince: at(3) });
  });

  it('keeps the lease of a running recount when another recount is asked for', () => {
    const leased = watched().recountRequested(at(2)).leaseJob(at(2));
    const askedAgain = leased.recountRequested(at(4));

    expect(askedAgain.recount?.dueAt).toEqual(leased.recount?.dueAt);
    expect(() => askedAgain.leaseJob(at(5))).toThrow('no recount that is due');
  });

  it('leaves a due recount when one was asked for after the count began, whatever the clocks say', () => {
    const leased = stored(watched().recountRequested(at(2)).leaseJob(at(2)));
    const after = (askedAt: Date) =>
      read(
        leased.recountRequested(askedAt),
        at(3),
        [],
        [SAM, ADA],
        ['team_1'],
        [],
        leased,
      );

    expect(after(at(4)).recount).toMatchObject({ dueAt: null, attempts: 0 });
    expect(after(at(1)).recount).toMatchObject({ dueAt: null, attempts: 0 });
    expect(read(leased, at(3), []).hasPendingJob).toBe(false);
  });

  it('keeps its keys free of characters a database cannot store', () => {
    const ledger = read(watched(), at(1), [sighting('a', at(0))]);

    expect(JSON.stringify(ledger.watching)).not.toContain('\\u0000');
    expect(ledger.watching.every((each) => !each.includes('\u0000'))).toBe(
      true,
    );
  });

  it('takes a silent baseline of a team that a watched person joins', () => {
    const joined = read(
      watched(),
      at(1),
      [{ ...sighting('old', at(-60)), teamId: TeamId.of('team_2') }],
      [SAM, ADA],
      ['team_1', 'team_2'],
    );

    expect(arrivedIn(joined)).toEqual([]);
  });

  it('announces a notice about the whole workspace to an admin it already ledgers as one, however old it is', () => {
    const aboutWorkspace = (person: UserId) => ({
      ...sighting('outage', at(-60), person),
      teamId: null,
      kind: 'notice' as const,
    });
    const before = read(
      ArrivalLedger.start(WorkspaceId.of('ws_1')),
      at(0),
      [],
      [SAM, ADA],
      ['team_1'],
      [SAM],
    );
    before.pullEvents();

    expect(
      arrivedIn(
        read(
          before,
          at(1),
          [aboutWorkspace(SAM)],
          [SAM, ADA],
          ['team_1'],
          [SAM],
        ),
      ),
    ).toEqual(['user_1 outage']);
    expect(
      arrivedIn(
        read(
          before,
          at(1),
          [aboutWorkspace(ADA)],
          [SAM, ADA],
          ['team_1'],
          [ADA],
        ),
      ),
    ).toEqual([]);
  });

  it('refuses a stored ledger that announced one item twice to a person', () => {
    expect(() =>
      ArrivalLedger.rehydrate({
        workspaceId: WorkspaceId.of('ws_1'),
        watching: [],
        announced: [
          {
            person: 'user_1',
            itemId: 'a',
            askedAt: NOW,
            toldAt: NOW,
            movedAt: NOW,
            opened: false,
          },
          {
            person: 'user_1',
            itemId: 'a',
            askedAt: NOW,
            toldAt: NOW,
            movedAt: NOW,
            opened: false,
          },
        ],
        sightedAt: null,
        sightedFrom: null,
        recount: null,
        version: 1,
      }),
    ).toThrow('announced the same item twice');
  });
});
