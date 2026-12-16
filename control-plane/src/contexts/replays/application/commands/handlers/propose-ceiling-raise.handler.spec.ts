import { ProposeCeilingRaiseHandler } from '@replays/application/commands/handlers/propose-ceiling-raise.handler';
import { ProposeCeilingRaiseCommand } from '@replays/application/commands/propose-ceiling-raise.command';
import type { CalibrationPlanning } from '@replays/application/services/replay-calibrations.service';
import {
  ACTOR,
  accessFor,
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  STATION_VIEW,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { aSet, NOW, STATION } from '@replays/domain/replays.fake-spec';
import { calibrationPlanOf } from '@replays/domain/services/calibration-plan';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { RaisedCeiling } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

const policyOf = (ceiling: number) =>
  SearchPolicy.of({
    enabled: true,
    monthlyCeiling: null,
    currency: 'USD',
    ceiling,
    periodMilliseconds: 1,
    onAlert: true,
    cooldownMilliseconds: 1,
    agent: null,
    iterations: null,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let added: ConfigPullRequest[];
let planning: CalibrationPlanning | null;
let schedule: StationSearchSchedule | null;
let openedElsewhere: boolean;

const propose = (
  ceiling: RaisedCeiling,
  mayPlan = true,
  to: number | null = null,
) =>
  new ProposeCeilingRaiseHandler(
    accessFor(memory, suppliers, mayPlan),
    { planOf: async () => planning },
    suppliers.configs,
    { ofStation: async () => schedule },
    {
      add: async (pullRequest) => {
        added.push(pullRequest);
      },
      // Pull requests the spec opens are at this station unless openedElsewhere moves them to another of the line.
      openRaisesAt: async () =>
        openedElsewhere ? [] : added.filter((each) => each.isOpen),
      openRaisesOnLine: async () => added.filter((each) => each.isOpen),
    },
    IDS,
    CLOCK,
    TRANSACTION,
  ).execute(
    new ProposeCeilingRaiseCommand(
      STATION_VIEW.teamId.value,
      STATION.stationId.value,
      ceiling,
      to,
      ACTOR,
    ),
  );

const skippingFor = (raise: CeilingRaise | null) =>
  StationSearchSchedule.create({
    station: STATION,
    setId: aSet().id,
    at: NOW,
  }).skipped('ceiling-too-low', NOW, NOW, null, raise);

beforeEach(() => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  added = [];
  planning = null;
  schedule = null;
  openedElsewhere = false;
  const set = aSet(3);
  set.pullEvents();
  memory.sets.set(set.id.value, set);
});

describe('ProposeCeilingRaiseHandler (R11 F1)', () => {
  it('proposes the raise a search skipped for, from the search ceiling written now', async () => {
    suppliers.lines.search = policyOf(12);
    schedule = skippingFor(policyOf(10).raiseTo(usd(20.3)));

    const proposed = await propose('search');

    expect(proposed).toMatchObject({
      outcome: 'proposed',
      raise: { ceiling: 'search', to: { amount: 21, currency: 'USD' } },
    });
    expect(added[0]?.ceilingRaise).toMatchObject({
      from: usd(12),
      to: usd(21),
    });
    expect(added[0]?.stationKey).toBe(STATION_VIEW.key);
  });

  it('proposes the raise a refused calibration names for the replay_check ceiling', async () => {
    planning = {
      plan: calibrationPlanOf({
        tasks: 3,
        repeats: 2,
        perRun: null,
        judgingPerSession: null,
        judgingPart: usd(0),
        ceiling: usd(10),
      }),
      refusal: null,
      raise: CeilingRaise.of({
        ceiling: 'replay_check',
        onStation: false,
        written: usd(10),
        needed: usd(45.5),
      }),
      resumes: null,
    };

    expect(await propose('replay_check')).toMatchObject({
      outcome: 'proposed',
      raise: { ceiling: 'replay_check', to: { amount: 46 } },
    });
  });

  it('proposes the higher of what a refused replay check names and what the plan names', async () => {
    suppliers.lines.threshold = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.1,
    });
    planning = {
      plan: calibrationPlanOf({
        tasks: 3,
        repeats: 2,
        perRun: null,
        judgingPerSession: null,
        judgingPart: usd(0),
        ceiling: usd(10),
      }),
      refusal: null,
      raise: suppliers.lines.threshold.raiseTo(usd(21.4)),
      resumes: null,
    };

    expect(await propose('replay_check', true, 31.82)).toMatchObject({
      outcome: 'proposed',
      raise: { ceiling: 'replay_check', to: { amount: 32 } },
    });

    added = [];

    expect(await propose('replay_check', true, 12)).toMatchObject({
      raise: { to: { amount: 22 } },
    });
  });

  it('proposes the line’s monthly_ceiling a calibration paused on the month names, and only for that ceiling (R11-P2-86)', async () => {
    planning = {
      plan: calibrationPlanOf({
        tasks: 3,
        repeats: 2,
        perRun: null,
        judgingPerSession: null,
        judgingPart: usd(0),
        ceiling: usd(10),
      }),
      refusal: null,
      raise: CeilingRaise.ofMonth({ written: null, needed: usd(55.62) }),
      resumes: null,
    };

    expect(await propose('replay_check')).toEqual({
      outcome: 'nothing-to-raise',
    });
    expect(await propose('search_month')).toMatchObject({
      outcome: 'proposed',
      raise: { ceiling: 'search_month', to: { amount: 56 } },
    });
    expect(added[0]?.ceilingRaise).toMatchObject({
      ceiling: 'search_month',
      onStation: false,
      from: null,
      to: usd(56),
    });

    // Another station of the line paused on the same month finds that pull request rather than opening a second.
    openedElsewhere = true;
    planning = planning && {
      ...planning,
      raise: CeilingRaise.ofMonth({ written: null, needed: usd(80) }),
    };

    expect(await propose('search_month')).toMatchObject({
      outcome: 'proposed',
      pullRequestId: added[0]?.id.value,
      raise: { ceiling: 'search_month', to: { amount: 56 } },
    });
    expect(added).toHaveLength(1);
  });

  it('proposes nothing when no start is refused under the ceiling, or it already pays', async () => {
    expect(await propose('replay_check')).toEqual({
      outcome: 'nothing-to-raise',
    });

    suppliers.lines.search = policyOf(25);
    schedule = skippingFor(policyOf(10).raiseTo(usd(20.3)));

    expect(await propose('search')).toEqual({ outcome: 'nothing-to-raise' });
    expect(added).toEqual([]);
  });

  it('answers a second click with the pull request the first one opened', async () => {
    suppliers.lines.search = policyOf(10);
    schedule = skippingFor(policyOf(10).raiseTo(usd(20.3)));

    const first = await propose('search');
    const second = await propose('search');

    expect(second).toEqual(first);
    expect(added).toHaveLength(1);
  });

  it('is for those who may plan', async () => {
    expect(await propose('search', false)).toMatchObject({
      outcome: 'forbidden',
    });
  });
});
