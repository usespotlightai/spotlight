import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { StationSearchSkipped } from '@replays/domain/events/station-search-skipped.event';
import { RequestLimitReachedError } from '@replays/domain/exceptions/request-limit-reached.error';
import { SearchInCooldownError } from '@replays/domain/exceptions/search-in-cooldown.error';
import {
  FINGERPRINT,
  LIVE_FINGERPRINT,
  later,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const created = () =>
  StationSearchSchedule.create({
    station: STATION,
    setId: ReplaySetId.of('set_1'),
    at: NOW,
  });

const OTHER = StationFingerprint.of('c'.repeat(64));

const tasks = (...names: string[]) => names.map((each) => TaskId.of(each));

let starts = 0;

const automatic = () => {
  starts += 1;

  return {
    searchId: SearchId.of(`search_${starts}`),
    request: null,
    candidates: [CandidateId.of(`live_${starts}`)],
    requestsPerDay: 3,
  };
};

const SEARCH = SearchId.of('search_running');

// Each request joins a search of its own, so the day counts each.
const searchOf = (request: string) => SearchId.of(`search_of_${request}`);

const join = (
  request: string,
  at: Date,
  requestsPerDay = 3,
  ofSearch: (each: CandidateId) => boolean = () => false,
) => ({
  searchId: searchOf(request),
  request: CandidateId.of(request),
  at,
  requestsPerDay,
  ofSearch,
});

// As a server stores it, for the next one to read.
const stateOf = (schedule: StationSearchSchedule) => ({
  station: schedule.station,
  setId: schedule.setId,
  lastStartedAt: schedule.lastStartedAt,
  lastSkip: schedule.lastSkip,
  searchedTasks: schedule.searchedTasks,
  alertPendingSince: schedule.alertPendingSince,
  rejected: schedule.rejected,
  rejectedAgainst: schedule.rejectedAgainst,
  lastRejectedAt: schedule.lastRejectedAt,
  lastImprovedAt: schedule.lastImprovedAt,
  requests: schedule.requests,
  pendingSteps: schedule.pendingSteps,
  checkAfter: schedule.checkAfter,
  version: schedule.version,
});

const joinOf = (request: string) => ({
  kind: 'join' as const,
  searchId: searchOf(request),
  request: CandidateId.of(request),
});

describe('StationSearchSchedule', () => {
  it('is due at once when created, with nothing searched yet', () => {
    const schedule = created();

    expect(schedule.isDue(NOW)).toBe(true);
    expect(schedule.lastStartedAt).toBeNull();
    expect(schedule.searchedTasks).toEqual([]);
  });

  it('offers the raise a too-low written search ceiling needs, from the ceiling written now, while searches skip for it (R11 F1)', () => {
    const raise = CeilingRaise.of({
      ceiling: 'search',
      onStation: false,
      written: Money.of(10, 'USD'),
      needed: Money.of(20.3, 'USD'),
    });
    const skipping = created().skipped(
      'ceiling-too-low',
      NOW,
      later(10),
      null,
      raise,
    );
    const policyOf = (ceiling: number, ceilingSized = false) =>
      SearchPolicy.of({
        enabled: true,
        monthlyCeiling: null,
        currency: 'USD',
        ceiling,
        ceilingSized,
        periodMilliseconds: 1,
        onAlert: true,
        cooldownMilliseconds: 1,
        agent: null,
        iterations: null,
        repeats: null,
        objective: null,
        requestsPerDay: 3,
      });

    expect(skipping.ceilingRaiseUnder(policyOf(12))?.to).toEqual(
      Money.of(21, 'USD'),
    );
    expect(skipping.ceilingRaiseUnder(policyOf(21))).toBeNull();
    expect(skipping.ceilingRaiseUnder(policyOf(10, true))).toBeNull();
    expect(
      skipping
        .skipped('no-agent', later(10), later(20))
        .ceilingRaiseUnder(policyOf(10)),
    ).toBeNull();
  });

  it('records a skip reason once per change of reason, keeping when it first skipped', () => {
    const once = created().skipped('set-too-small', NOW, later(10));
    const twice = once.skipped('set-too-small', later(10), later(20));
    const changed = twice.skipped('no-agent', later(20), later(30));
    const events = changed.pullEvents();

    expect(twice.lastSkip).toEqual({
      reason: 'set-too-small',
      at: NOW,
      raise: null,
    });
    expect(twice.checkAfter).toEqual(later(20));
    expect(events).toEqual([
      new StationSearchSkipped(
        STATION.workspaceId,
        STATION.teamId,
        STATION.lineId,
        STATION.stationId,
        'set-too-small',
        NOW,
      ),
      new StationSearchSkipped(
        STATION.workspaceId,
        STATION.teamId,
        STATION.lineId,
        STATION.stationId,
        'no-agent',
        later(20),
      ),
    ]);
  });

  it('keeps the first alert and looks at once when one fires', () => {
    const waiting = created().postponed(later(100));
    const alerted = waiting.alerted(later(5)).alerted(later(6));

    expect(alerted.alertPendingSince).toEqual(later(5));
    expect(alerted.checkAfter).toEqual(later(5));
  });

  it('looks at once when the set changes after a skip that waited on its tasks, and keeps any other wait', () => {
    const tooSmall = created().skipped('set-too-small', NOW, later(100));
    const cooling = created().skipped('cooldown', NOW, later(100));

    expect(tooSmall.setChanged(later(5)).checkAfter).toEqual(later(5));
    expect(
      created()
        .skipped('no-fresh-held-out', NOW, later(100))
        .setChanged(later(5)).checkAfter,
    ).toEqual(later(5));
    expect(
      created()
        .skipped('replay-uncalibrated', NOW, later(100))
        .setChanged(later(5)).checkAfter,
    ).toEqual(later(5));
    expect(cooling.setChanged(later(5))).toBe(cooling);
    expect(tooSmall.setChanged(later(200))).toBe(tooSmall);
  });

  it('on start, clears the skip and the alert, and keeps each searched task once while it is in the set, the earliest searched first', () => {
    const started = created()
      .skipped('cooldown', NOW, later(1))
      .alerted(later(1))
      .started({
        searched: tasks('a', 'b', 'gone'),
        inSet: tasks('a', 'b', 'c', 'gone'),
        at: later(2),
        cooldownMilliseconds: 10,
        ...automatic(),
      })
      .started({
        searched: tasks('b', 'c', 'c'),
        inSet: tasks('a', 'b', 'c'),
        at: later(20),
        cooldownMilliseconds: 10,
        ...automatic(),
      });

    expect(started.lastSkip).toBeNull();
    expect(started.alertPendingSince).toBeNull();
    expect(started.lastStartedAt).toEqual(later(20));
    expect(started.checkAfter).toEqual(later(30));
    expect(started.searchedTasks).toEqual(tasks('a', 'b', 'c'));
  });

  it('refuses a start inside the cooldown of the last one', () => {
    const started = created().started({
      searched: tasks('a'),
      inSet: tasks('a'),
      at: NOW,
      cooldownMilliseconds: 10,
      ...automatic(),
    });

    expect(() =>
      started.started({
        searched: tasks('a'),
        inSet: tasks('a'),
        at: later(9),
        cooldownMilliseconds: 10,
        ...automatic(),
      }),
    ).toThrow(SearchInCooldownError);
  });

  it('restarts the cooldown when a config is rejected, and remembers each rejected config once', () => {
    const started = created().started({
      searched: tasks('a'),
      inSet: tasks('a'),
      at: NOW,
      cooldownMilliseconds: 10,
      ...automatic(),
    });
    const rejected = started
      .configRejected(FINGERPRINT, LIVE_FINGERPRINT, later(8))
      .configRejected(FINGERPRINT, LIVE_FINGERPRINT, later(9))
      .configRejected(OTHER, LIVE_FINGERPRINT, later(5));

    expect(rejected.rejected).toEqual([FINGERPRINT, OTHER]);
    expect(rejected.rejectedAgainst).toEqual(LIVE_FINGERPRINT);
    expect(rejected.lastRejectedAt).toEqual(later(9));
    expect(rejected.cooldownFrom).toEqual(later(9));
    expect(() =>
      rejected.started({
        searched: tasks('a'),
        inSet: tasks('a'),
        at: later(18),
        cooldownMilliseconds: 10,
        ...automatic(),
      }),
    ).toThrow(SearchInCooldownError);
    expect(
      rejected.started({
        searched: tasks('a'),
        inSet: tasks('a'),
        at: later(19),
        cooldownMilliseconds: 10,
        ...automatic(),
      }).lastStartedAt,
    ).toEqual(later(19));
  });

  it('forgets rejected configs once the live config of the station changes', () => {
    const rejected = created().configRejected(
      FINGERPRINT,
      LIVE_FINGERPRINT,
      later(8),
    );

    expect(rejected.liveChanged(LIVE_FINGERPRINT)).toBe(rejected);
    // A reverted config still live until its revert applies keeps its rejection.
    expect(rejected.liveChanged(FINGERPRINT)).toBe(rejected);
    expect(rejected.liveChanged(OTHER)).toMatchObject({
      rejected: [],
      rejectedAgainst: null,
      lastRejectedAt: later(8),
    });
    expect(
      rejected.configRejected(FINGERPRINT, OTHER, later(9)).rejected,
    ).toEqual([FINGERPRINT]);
  });

  it('rejects no config for a pull request that leaves the config as it was, as a raised ceiling does', () => {
    const schedule = created();

    expect(
      schedule.configRejected(LIVE_FINGERPRINT, LIVE_FINGERPRINT, later(8)),
    ).toBe(schedule);
  });

  it('forgets a rejection when its pull request reopens, and keeps the cooldown', () => {
    const reopened = created()
      .configRejected(FINGERPRINT, LIVE_FINGERPRINT, later(8))
      .configReopened(FINGERPRINT);

    expect(reopened).toMatchObject({
      rejected: [],
      rejectedAgainst: null,
      lastRejectedAt: later(8),
    });
    expect(reopened.hasRejected(FINGERPRINT)).toBe(false);
  });

  it('leaves the automatic schedule as it is for a requested start, but counts its searched tasks', () => {
    const before = created()
      .started({
        searched: tasks('a'),
        inSet: tasks('a', 'b', 'c'),
        at: NOW,
        cooldownMilliseconds: 10,
        ...automatic(),
      })
      .alerted(later(1));
    const after = before.started({
      searched: tasks('b'),
      inSet: tasks('a', 'b', 'c'),
      at: later(2),
      cooldownMilliseconds: 1_000,
      searchId: SearchId.of('search_requested'),
      request: CandidateId.of('requested'),
      candidates: [CandidateId.of('live'), CandidateId.of('requested')],
      requestsPerDay: 3,
    });

    expect(after.lastStartedAt).toEqual(before.lastStartedAt);
    expect(after.alertPendingSince).toEqual(before.alertPendingSince);
    expect(after.checkAfter).toEqual(before.checkAfter);
    expect(after.searchedTasks.map((each) => each.value)).toEqual(['a', 'b']);
    expect(after.requests).toEqual({
      day: later(2).toISOString().slice(0, 10),
      counted: [CandidateId.of('requested')],
    });
  });

  it('takes 3 requests a station a day, and more the next day', () => {
    const day = new Date('2026-10-29T08:00:00.000Z');
    const nextDay = new Date('2026-10-30T00:00:01.000Z');
    const full = created()
      .requested(join('a', day))
      .requested(join('b', day))
      .requested(join('c', day));

    expect(full.takesRequestOn(day, 3)).toBe(false);
    expect(() => full.requested(join('d', day))).toThrow(
      RequestLimitReachedError,
    );
    expect(full.requested(join('e', nextDay)).requests).toEqual({
      day: '2026-10-30',
      counted: [CandidateId.of('e')],
    });
  });

  it('takes as many requests a day as the search of the station allows', () => {
    const day = new Date('2026-10-29T08:00:00.000Z');
    const once = created().requested(join('a', day, 1));

    expect(once.takesRequestOn(day, 1)).toBe(false);
    expect(() => once.requested(join('b', day, 1))).toThrow(
      new RequestLimitReachedError(
        STATION.stationId,
        1,
        new Date('2026-10-30T00:00:00.000Z'),
      ),
    );
    expect(once.requested(join('b', day, 5)).takesRequestOn(day, 5)).toBe(true);
  });

  it('counts a search once a day: a request that joins a search it counted that day takes none (DOP-12)', () => {
    const day = new Date('2026-10-29T08:00:00.000Z');
    const ofSearch = (each: CandidateId) => each.equals(CandidateId.of('a'));
    const once = created().requested(join('a', day, 1));
    const joined = once.requested(join('b', day, 1, ofSearch));

    expect(once.takesJoinOn(day, 1, SEARCH, ofSearch)).toBe(true);
    expect(
      once.takesJoinOn(day, 1, SearchId.of('search_next'), () => false),
    ).toBe(false);
    expect(joined.requests?.counted).toEqual([CandidateId.of('a')]);
    expect(joined.pendingSteps.map((each) => each.request)).toEqual([
      CandidateId.of('a'),
      CandidateId.of('b'),
    ]);
    expect(
      joined.requested(
        join('c', new Date('2026-10-30T08:00:00.000Z'), 1, ofSearch),
      ).requests,
    ).toEqual({ day: '2026-10-30', counted: [CandidateId.of('c')] });
  });

  describe('two requests that join a search at the same moment', () => {
    const day = new Date('2026-10-29T08:00:00.000Z');
    const same = <T>(step: T) => ({ ...step, searchId: SEARCH });
    const both = () =>
      created()
        .requested(same(join('a', day, 1)))
        .requested(same(join('b', day, 1)));
    const counted = (schedule: StationSearchSchedule) =>
      schedule.requests?.counted.map((each) => each.value) ?? [];

    it('count as one, however they end', () => {
      expect(counted(both())).toEqual(['a']);
      for (const [one, other] of [
        ['a', 'b'],
        ['b', 'a'],
      ]) {
        expect(
          counted(
            both()
              .stepConfirmed(same(joinOf(one)))
              .stepConfirmed(same(joinOf(other))),
          ),
        ).toHaveLength(1);
        expect(
          counted(
            both()
              .stepConfirmed(same(joinOf(one)))
              .stepWithdrawn(same(joinOf(other))),
          ),
        ).toEqual([one]);
        expect(
          counted(
            both()
              .stepWithdrawn(same(joinOf(one)))
              .stepConfirmed(same(joinOf(other))),
          ),
        ).toEqual([other]);
        expect(
          counted(
            both()
              .stepWithdrawn(same(joinOf(one)))
              .stepWithdrawn(same(joinOf(other))),
          ),
        ).toEqual([]);
      }
    });

    it('count as one while the start of that search is not confirmed yet', () => {
      const step = { ...automatic(), searchId: SEARCH };
      const starting = created()
        .started({
          ...step,
          searched: tasks('a'),
          inSet: tasks('a'),
          at: day,
          cooldownMilliseconds: 10,
        })
        .requested(same(join('a', day)))
        .requested(same(join('b', day)));

      expect(counted(starting)).toEqual(['a']);
      expect(counted(starting.stepWithdrawn(same(joinOf('a'))))).toEqual(['b']);
    });

    it('count as one from then on where the release before counted both, whichever comes to an end first, and the schedule loads again', () => {
      const both = StationSearchSchedule.rehydrate({
        ...stateOf(
          created()
            .requested(same(join('a', day)))
            .requested(same(join('b', day))),
        ),
        requests: {
          day: '2026-10-29',
          counted: [CandidateId.of('a'), CandidateId.of('b')],
        },
      });

      expect(counted(both)).toEqual(['a', 'b']);
      for (const [one, other] of [
        ['a', 'b'],
        ['b', 'a'],
      ]) {
        const confirmed = both.stepConfirmed(same(joinOf(one)));
        const withdrawn = both.stepWithdrawn(same(joinOf(one)));

        expect(counted(confirmed)).toEqual([one]);
        expect(counted(withdrawn)).toEqual([other]);
        for (const each of [confirmed, withdrawn]) {
          expect(
            counted(StationSearchSchedule.rehydrate(stateOf(each))),
          ).toEqual(counted(each));
        }
      }
    });

    it('count again on the next day', () => {
      const next = new Date('2026-10-30T00:00:00.000Z');

      expect(both().takesJoinOn(day, 1, SEARCH, () => false)).toBe(true);
      expect(counted(both().requested(same(join('c', next, 1))))).toEqual([
        'c',
      ]);
    });

    it('count as two when they join two searches', () => {
      const two = created()
        .requested(join('a', day, 2))
        .requested(join('b', day, 2));

      expect(counted(two)).toEqual(['a', 'b']);
      expect(counted(two.stepWithdrawn(joinOf('a')))).toEqual(['b']);
    });

    it('do not take over the count of a request that leaves another search', () => {
      const three = both()
        .stepConfirmed(same(joinOf('a')))
        .requested(join('c', day, 2));

      expect(counted(three)).toEqual(['a', 'c']);
      expect(counted(three.stepWithdrawn(joinOf('c')))).toEqual(['a']);
    });
  });

  it('takes no request for a search that only proposes a change for a canary (DOP-12)', () => {
    const day = new Date('2026-10-29T08:00:00.000Z');
    const full = created().requested(join('a', day, 1));
    const started = full.started({
      searchId: SearchId.of('search_canary'),
      request: CandidateId.of('ask_canary'),
      candidates: [],
      searched: [],
      inSet: [],
      at: day,
      cooldownMilliseconds: 0,
      requestsPerDay: 1,
      countsRequest: false,
    });

    expect(started.requests?.counted).toEqual([CandidateId.of('a')]);
    expect(started.pendingSteps.map((each) => each.request)).toEqual([
      CandidateId.of('a'),
      CandidateId.of('ask_canary'),
    ]);
  });

  it('gives back the requests of a search that learned nothing, and forgets the day once none is left (DOP-12)', () => {
    const day = new Date('2026-10-29T08:00:00.000Z');
    const counted = created()
      .requested(join('a', day))
      .requested(join('b', day));
    const refunded = counted.refunded((each) =>
      each.equals(CandidateId.of('a')),
    );

    expect(refunded.requests).toEqual({
      day: '2026-10-29',
      counted: [CandidateId.of('b')],
    });
    expect(refunded.refunded(() => true).requests).toBeNull();
    expect(counted.refunded(() => false)).toBe(counted);
  });

  it('counts requests afresh from the next 00:00 UTC, also across a month and a year', () => {
    const late = new Date('2026-10-29T23:59:59.000Z');
    const full = created().requested(join('a', late, 1));

    expect(full.requestsResetAfter(late)).toEqual(
      new Date('2026-10-30T00:00:00.000Z'),
    );
    expect(full.takesRequestOn(full.requestsResetAfter(late), 1)).toBe(true);
    expect(
      created().requestsResetAfter(new Date('2026-12-31T00:00:00.000Z')),
    ).toEqual(new Date('2027-01-01T00:00:00.000Z'));
  });

  it('keeps the requests it counted after the limit goes down', () => {
    const day = '2026-10-29';
    const stored = StationSearchSchedule.rehydrate({
      station: STATION,
      setId: ReplaySetId.of('set_1'),
      lastStartedAt: null,
      lastSkip: null,
      searchedTasks: [],
      alertPendingSince: null,
      rejected: [],
      rejectedAgainst: null,
      lastRejectedAt: null,
      lastImprovedAt: null,
      requests: {
        day,
        counted: ['a', 'b', 'c', 'd', 'e'].map((each) => CandidateId.of(each)),
      },
      pendingSteps: [],
      checkAfter: NOW,
      version: 0,
    });

    expect(stored.takesRequestOn(new Date(`${day}T12:00:00.000Z`), 3)).toBe(
      false,
    );
  });

  it('keeps the latest time a merged pull request improved the station', () => {
    expect(
      created().improved(later(9)).improved(later(5)).lastImprovedAt,
    ).toEqual(later(9));
  });

  it('rejects a stored schedule that records a searched task twice', () => {
    expect(() =>
      StationSearchSchedule.rehydrate({
        station: STATION,
        setId: ReplaySetId.of('set_1'),
        lastStartedAt: null,
        lastSkip: null,
        searchedTasks: tasks('a', 'a'),
        alertPendingSince: null,
        rejected: [],
        rejectedAgainst: null,
        lastRejectedAt: null,
        lastImprovedAt: null,
        requests: null,
        pendingSteps: [],
        checkAfter: NOW,
        version: 0,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('withdraws only its own request when another request counted after it', () => {
    const day = new Date('2026-10-29T08:00:00.000Z');
    const countedA = created().requested(join('a', day));
    const countedB = countedA.requested(join('b', day));
    const withdrawnA = countedB.stepWithdrawn(joinOf('a'));

    expect(withdrawnA.requests).toEqual({
      day: '2026-10-29',
      counted: [CandidateId.of('b')],
    });
    expect(withdrawnA.pendingSteps.map((each) => each.request)).toEqual([
      CandidateId.of('b'),
    ]);
    expect(
      withdrawnA
        .requested(join('c', day))
        .requested(join('d', day))
        .takesRequestOn(day, 3),
    ).toBe(false);
  });

  it('keeps an alert and a skip that came after a start it withdraws', () => {
    const before = created().postponed(later(1));
    const start = {
      ...automatic(),
      searched: tasks('a'),
      inSet: tasks('a', 'b'),
    };
    const started = before.started({
      ...start,
      at: later(2),
      cooldownMilliseconds: 100,
    });
    const alerted = started.alerted(later(3));
    const withdrawn = alerted.stepWithdrawn({
      kind: 'start',
      searchId: start.searchId,
      request: null,
    });

    expect(withdrawn.alertPendingSince).toEqual(later(3));
    expect(withdrawn.lastStartedAt).toBeNull();
    expect(withdrawn.searchedTasks).toEqual([]);
    expect(withdrawn.checkAfter).toEqual(later(1));
    expect(withdrawn.pendingSteps).toEqual([]);
  });

  it('restores what a start replaced while nothing else changed it', () => {
    const before = created()
      .skipped('cooldown', NOW, later(1))
      .alerted(later(1));
    const start = { ...automatic(), searched: tasks('a'), inSet: tasks('a') };
    const withdrawn = before
      .started({ ...start, at: later(2), cooldownMilliseconds: 100 })
      .stepWithdrawn({
        kind: 'start',
        searchId: start.searchId,
        request: null,
      });

    expect(withdrawn).toMatchObject({
      lastStartedAt: null,
      lastSkip: before.lastSkip,
      alertPendingSince: later(1),
      checkAfter: before.checkAfter,
      searchedTasks: [],
      pendingSteps: [],
    });
  });

  it('is due again once a start is withdrawn, also when a look since then made it wait for the period of that start', () => {
    const start = { ...automatic(), searched: tasks('a'), inSet: tasks('a') };
    const waiting = created()
      .started({ ...start, at: later(2), cooldownMilliseconds: 100 })
      .postponed(later(702));
    const withdrawn = waiting.stepWithdrawn({
      kind: 'start',
      searchId: start.searchId,
      request: null,
    });

    expect(withdrawn.lastStartedAt).toBeNull();
    expect(withdrawn.isDue(later(3))).toBe(true);
  });

  it('keeps a later start when an earlier start is withdrawn, and undoes a step once', () => {
    const first = {
      ...automatic(),
      searched: tasks('a'),
      inSet: tasks('a', 'b'),
    };
    const second = {
      ...automatic(),
      searched: tasks('b'),
      inSet: tasks('a', 'b'),
    };
    const both = created()
      .started({ ...first, at: NOW, cooldownMilliseconds: 10 })
      .stepConfirmed({ kind: 'start', searchId: first.searchId, request: null })
      .started({ ...second, at: later(20), cooldownMilliseconds: 10 });
    const firstAgain = both.stepWithdrawn({
      kind: 'start',
      searchId: first.searchId,
      request: null,
    });
    const withdrawn = both.stepWithdrawn({
      kind: 'start',
      searchId: second.searchId,
      request: null,
    });

    expect(firstAgain).toBe(both);
    expect(withdrawn.lastStartedAt).toEqual(NOW);
    expect(withdrawn.checkAfter).toEqual(later(10));
    expect(withdrawn.searchedTasks).toEqual(tasks('a'));
    expect(
      withdrawn.stepWithdrawn({
        kind: 'start',
        searchId: second.searchId,
        request: null,
      }),
    ).toBe(withdrawn);
  });

  it('keeps a task a later step also searched when an earlier step is withdrawn', () => {
    const first = { ...automatic(), searched: tasks('a'), inSet: tasks('a') };
    const second = { ...automatic(), searched: tasks('a'), inSet: tasks('a') };
    const startOf = (searchId: SearchId) => ({
      kind: 'start' as const,
      searchId,
      request: null,
    });
    const both = created()
      .started({ ...first, at: NOW, cooldownMilliseconds: 10 })
      .started({ ...second, at: later(20), cooldownMilliseconds: 10 });

    const firstGone = both.stepWithdrawn(startOf(first.searchId));
    expect(firstGone.searchedTasks).toEqual(tasks('a'));
    expect(
      firstGone.stepWithdrawn(startOf(second.searchId)).searchedTasks,
    ).toEqual([]);

    const secondConfirmed = both.stepConfirmed(startOf(second.searchId));
    expect(
      secondConfirmed.stepWithdrawn(startOf(first.searchId)).searchedTasks,
    ).toEqual(tasks('a'));
  });

  it('knows since when its oldest step is pending, and forgets a confirmed one', () => {
    const pending = created()
      .requested(join('a', later(5)))
      .requested(join('b', later(2)));

    expect(pending.stepsPendingSince).toEqual(later(2));
    expect(
      pending.stepConfirmed(joinOf('b')).stepConfirmed(joinOf('a'))
        .stepsPendingSince,
    ).toBeNull();
    expect(pending.stepConfirmed(joinOf('a')).requests?.counted).toEqual([
      CandidateId.of('a'),
      CandidateId.of('b'),
    ]);
  });
});
