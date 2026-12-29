import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import {
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  snapshotsFor,
  stepsFor,
  TRANSACTION,
  usageFor,
} from '@replays/application/services/replays.fake-spec';
import {
  type SearchBeginning,
  StartSearch,
} from '@replays/application/services/start-search.service';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { SearchStarted } from '@replays/domain/events/search-started.event';
import { SearchInProgressError } from '@replays/domain/exceptions/search-in-progress.error';
import { UnknownReplaySetError } from '@replays/domain/exceptions/unknown-replay-set.error';
import { UnsearchableRequestError } from '@replays/domain/exceptions/unsearchable-request.error';
import {
  aBudget,
  AGENT,
  aSearch,
  aSet,
  candidateOf,
  FINGERPRINT,
  NOW,
  SEARCH_ID,
  sha256,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const DAY = 24 * 60 * 60_000;

const SET = aSet(10);

const POLICY = SearchPolicy.of({
  enabled: true,
  monthlyCeiling: 1_000,
  currency: 'USD',
  ceiling: 30,
  periodMilliseconds: 7 * DAY,
  onAlert: true,
  cooldownMilliseconds: DAY,
  agent: null,
  iterations: null,
  repeats: null,
  objective: null,
  requestsPerDay: 3,
});

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;

const starting = () =>
  new StartSearch(
    snapshotsFor(memory, suppliers),
    stepsFor(memory, suppliers),
    memory.setRepository,
    memory.searchRepository,
    memory.scheduleRepository,
    memory.budgetRepository,
    memory.months(),
    { sha256 },
    IDS,
    CLOCK,
    TRANSACTION,
    judgesReading(),
    usageFor(memory),
  );

const begin = (over: Partial<SearchBeginning> = {}) =>
  starting().begin({
    id: SEARCH_ID,
    set: SET,
    agent: AGENT,
    budget: aBudget({ ceiling: 30 }),
    calibrates: false,
    objective: 'success',
    trigger: 'schedule',
    policy: POLICY,
    requested: null,
    ...over,
  });

const admissions = () =>
  [...memory.budgets.values()].flatMap((each) =>
    each.admissions.map((admission) => admission.searchId.value),
  );

const pendingSteps = () =>
  present(memory.schedules.get(STATION.stationId.value)).pendingSteps;

// Another search that starts at the station between the look and the start.
const another = SearchId.of('search_other');

beforeEach(async () => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  await memory.setRepository.add(SET);
  await memory.scheduleRepository.add(
    StationSearchSchedule.create({ station: STATION, setId: SET.id, at: NOW }),
  );
});

describe('StartSearch', () => {
  it('holds the ceiling of the search it starts in the month of its line, leaves no step to settle, and names Spotlight as who started it', async () => {
    await begin();

    const [month] = [...memory.budgets.values()];

    expect(month).toMatchObject({
      lineId: STATION.lineId,
      workspaceId: STATION.workspaceId,
      teamId: STATION.teamId,
    });
    expect(admissions()).toEqual([SEARCH_ID.value]);
    expect(memory.searches.has(SEARCH_ID.value)).toBe(true);
    expect(pendingSteps()).toEqual([]);
    expect(
      memory.events.find((each) => each instanceof SearchStarted)?.change.by,
    ).toEqual(ChangeActor.spotlight(STATION.workspaceId));
  });

  it('gives the month its money back when the station already has a search, and starts nothing', async () => {
    memory.searches.set(another.value, aSearch({ id: another.value }));

    await expect(begin()).rejects.toThrow(SearchInProgressError);

    expect(admissions()).toEqual([]);
    expect(pendingSteps()).toEqual([]);
    expect(memory.candidates.size).toBe(0);
    expect(memory.searches.has(SEARCH_ID.value)).toBe(false);
  });

  it('replaces only the search it was told to, and leaves another one that has the station by now', async () => {
    const replaced = SearchId.of('search_replaced');

    memory.searches.set(another.value, aSearch({ id: another.value }));

    await expect(
      begin({ replaces: { id: replaced, refreshed: null } }),
    ).rejects.toThrow(SearchInProgressError);

    expect(admissions()).toEqual([]);
    expect(pendingSteps()).toEqual([]);
    expect(memory.candidates.size).toBe(0);
    expect(memory.searches.get(another.value)?.isActive).toBe(true);
    expect(memory.searches.has(SEARCH_ID.value)).toBe(false);
  });

  it('undoes the start when another search took the station meanwhile: its money, its step and its candidate', async () => {
    const { add } = memory.candidateRepository;

    Object.assign(memory.candidateRepository, {
      add: async (each: Parameters<typeof add>[0]) => {
        await add(each);
        memory.searches.set(another.value, aSearch({ id: another.value }));
      },
    });

    await expect(begin()).rejects.toThrow(SearchInProgressError);

    expect(admissions()).toEqual([]);
    expect(pendingSteps()).toEqual([]);
    expect(memory.candidates.size).toBe(0);
    expect(memory.searches.has(SEARCH_ID.value)).toBe(false);
  });

  it('undoes the start when its set was deleted meanwhile', async () => {
    memory.sets.clear();

    await expect(begin()).rejects.toThrow(UnknownReplaySetError);

    expect(admissions()).toEqual([]);
    expect(pendingSteps()).toEqual([]);
    expect(memory.candidates.size).toBe(0);
  });

  it('refuses a request that changes what no search may change, before it holds any money', async () => {
    const candidate = candidateOf(
      'searched',
      'candidate_asked',
      null,
      null,
      FINGERPRINT,
      [],
      { kind: 'gate' },
    );

    await expect(
      begin({
        trigger: 'request',
        requested: {
          candidate,
          request: SearchRequest.of({
            candidateId: candidate.id,
            name: CandidateName.searched('gate'),
            requestedBy: UserId.of('user_1'),
          }),
        },
      }),
    ).rejects.toThrow(UnsearchableRequestError);

    expect(memory.budgets.size).toBe(0);
  });

  it('gates a fix for a pattern on new tasks as the line writes it, and no other search', async () => {
    const aim = PatternAim.of({
      code: '{"detector":"cost-outlier"}',
      shows: 'Runs cost more than they used to',
      gate: 'yes',
      tasks: SET.entries.slice(0, 3).map((each) => each.taskId),
      runs: [],
    });

    await begin({
      aim,
      objective: 'pattern',
      trigger: 'request',
      asked: SearchAsk.of({
        id: CandidateId.of('ask_pattern'),
        name: CandidateName.searched('pattern'),
        hypothesis: Hypothesis.of('Runs cost more than they used to.'),
        requestedBy: null,
        from: 1,
      }),
    });

    expect(memory.searches.get(SEARCH_ID.value)?.gate).toMatchObject({
      needed: POLICY.gateTasks,
      waitDays: POLICY.gateWaitDays,
    });

    memory.searches.clear();
    memory.budgets.clear();
    await begin({ id: another });

    expect(memory.searches.get(another.value)?.gate).toBeNull();
  });
});
