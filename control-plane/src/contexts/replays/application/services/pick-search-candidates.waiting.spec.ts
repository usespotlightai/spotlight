import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import {
  calibrationsFor,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  liveFrom,
  QUIET,
  TRANSACTION,
  signalsShowing,
} from '@replays/application/services/replays.fake-spec';
import { resultPendingAt } from '@replays/application/services/result-pending';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { SearchVersionConflictError } from '@replays/domain/exceptions/search-version-conflict.error';
import {
  aSearch,
  aSet,
  BY,
  candidateOf,
  later,
  NOW,
  replayedAs,
  replayFor,
  searchRunIds,
} from '@replays/domain/replays.fake-spec';
import { scoresOf } from '@replays/domain/services/search-scores';
import { signTestOf } from '@replays/domain/services/sign-test';
import type { Block } from '@replays/domain/value-objects/block-shape';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
import {
  type ReplaysReactions,
  replaysSubscribers,
} from '@replays/presentation/events/replays.subscribers';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const FIX = CandidateId.of('candidate_fix');
// The fix's searched replay showed the pattern on none of 4 tasks the live config showed it on.
const FIX_SCREEN = { tasks: 4, seedRecurs: 4, candidateRecurs: 0 };
// A time of the day the searches ran, as at station 4f8dd738 (R11-P1-105).
const AT = (time: string): Date => new Date(`2026-10-01T${time}:00.000Z`);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const FIX_PROMPT = 'Build it. The shell tool is Bash.';
const RUN_ONE = RunId.of('search_run_1');
const charged = { spent: Money.of(1, 'USD'), unpriced: 0 };

// The pattern of the first 3 tasks of the set, with no runs to tell how often it comes: the line's gate waits for new tasks.
const PATTERN_OF_THREE = (set: ReplaySet) =>
  PatternAim.of({
    code: '{"mode":"failing-tool-call","failure":"f"}',
    shows: 'The run calls bash, and the call fails',
    gate: 'yes',
    tasks: set.entries.slice(0, 3).map((each) => each.taskId),
    runs: [],
  });

// Gate (a) on its held-out tasks: one win, which no sign test can pass.
const UNDECIDED_GATE = {
  ...signTestOf({ wins: 1, losses: 0, ties: 0 }, 1),
  searchedDrop: 1,
  heldOutDrop: 1,
  fitted: false,
};

const UNDECIDED = partial<SignalledReplays>({
  gatesOf: async () => ({
    screens: new Map([[FIX.value, FIX_SCREEN]]),
    gates: new Map([[FIX.value, UNDECIDED_GATE]]),
  }),
});

const searchesOn = (enabled: boolean): SearchPolicy =>
  SearchPolicy.of({
    enabled,
    monthlyCeiling: null,
    currency: 'USD',
    ceiling: 10,
    periodMilliseconds: DAY,
    onAlert: false,
    cooldownMilliseconds: DAY,
    agent: null,
    iterations: null,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

const ANOTHER_JUDGE = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'claude-sonnet-5-5',
  effort: 'high',
});

let judge: TeamJudge;
let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let pullRequests: InMemoryConfigPullRequests;
// When Spotlight decides: a test moves it to when each search ended.
let clockAt: Date;
const clock = { now: () => clockAt, sleep: async () => {} };

/**
 * A finished search whose one candidate did clearly better than the live
 * config on its held-out tasks: the live config failed every one of them,
 * the candidate none. Its pick proves it.
 */
const provenSearch = async (
  input: {
    readonly id?: string;
    // When it started, and when it finished; else just after NOW.
    readonly at?: Date;
    readonly endsAt?: Date;
    readonly aim?: (set: ReplaySet) => PatternAim;
  } = {},
): Promise<Search> => {
  const set = aSet(30);
  const ids = searchRunIds();
  const start = input.at ?? NOW;
  const step = (ms: number) => new Date(start.getTime() + ms);
  const searching = aSearch({
    set,
    ...(input.id === undefined ? {} : { id: input.id }),
    ...(input.at === undefined ? {} : { at: input.at }),
    ...(input.aim === undefined ? {} : { aim: input.aim(set) }),
  })
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      charged,
      start,
      ids,
      true,
    )
    // A pattern search reads first whether its seed shows the pattern: on 4 of 6 replays of its tasks, 1 of 14 of the others.
    .reproduced(
      { tasks: 3, shown: 4, scored: 6, otherShown: 1, otherScored: 14 },
      start,
      ids,
    )
    .acceptProposal(
      RUN_ONE,
      {
        candidateId: FIX,
        name: CandidateName.searched('fix'),
        replayId: ReplayId.of('replay_fix'),
      },
      null,
    );
  const heldOutRuns = new Set(
    searching.split.heldOutRuns.map((each) => each.value),
  );
  const seed = replayedAs(
    replayFor(
      set,
      'replay_seed',
      'candidate_live',
      null,
      true,
      1,
      searching.id,
    ),
    (original) => (heldOutRuns.has(original) ? 'failed' : 'completed'),
  );
  const searched = replayedAs(
    replayFor(
      set,
      'replay_fix',
      FIX.value,
      searching.split.searchedRuns,
      false,
      1,
      searching.id,
    ),
    () => 'completed',
  );
  let built = searching
    .recordRunEnd(RUN_ONE, { failed: false, started: true }, step(1), ids)
    .recordAgentSpend(RUN_ONE, ModelSpent.of([], 0), step(1), ids)
    .recordReplayEndState(
      ReplayId.of('replay_fix'),
      'finished',
      charged,
      step(2),
      ids,
      true,
    );

  while (built.activeRun) {
    const run = built.activeRun;

    built = built
      .recordRunEnd(run, { failed: false, started: true }, step(3), ids)
      .recordAgentSpend(run, ModelSpent.of([], 0), step(3), ids);
  }

  const holding = built.heldOutFrom(
    scoresOf(
      built,
      [seed, searched].map((each) => each.outcome()),
      0.05,
    ),
    () => ReplayId.of('replay_held_out_fix'),
    step(4),
    // A pattern search holds out the candidate whose searched replay cut the pattern.
    new Map([[FIX.value, FIX_SCREEN]]),
  );
  const heldOut = replayedAs(
    replayFor(
      set,
      'replay_held_out_fix',
      FIX.value,
      holding.split.heldOutRuns,
      false,
      1,
      searching.id,
    ),
    () => 'completed',
  );
  const finished = holding.heldOut.reduce(
    (each, held) =>
      each.recordReplayEndState(
        held.replay.replayId,
        'finished',
        charged,
        input.endsAt ?? step(5),
        ids,
        true,
      ),
    holding,
  );

  for (const each of [seed, searched, heldOut]) {
    await memory.replayRepository.add(each);
  }
  for (const each of [
    candidateOf('live'),
    candidateOf(
      'searched',
      FIX.value,
      null,
      null,
      StationFingerprint.of('e'.repeat(64)),
      [],
      { prompt: FIX_PROMPT },
    ),
  ]) {
    memory.candidates.set(each.id.value, each);
  }
  finished.pullEvents();
  memory.searches.set(finished.id.value, finished);

  return finished;
};

const picking = (signalled: SignalledReplays = signalsShowing()) =>
  new PickSearchCandidates(
    memory.searchRepository,
    memory.replayRepository,
    pullRequests,
    memory.candidateRepository,
    memory.scheduleRepository,
    new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    ),
    signalled,
    suppliers.lines,
    new SearchThresholds(
      memory.setRepository,
      suppliers.lines,
      calibrationsFor(memory, suppliers),
    ),
    suppliers.configs,
    judgesReading(() => ({
      status: 'set',
      judge,
      profile: A_JUDGE_PROFILE,
    })),
    IDS,
    clock,
    TRANSACTION,
    QUIET,
  );

const ended = (search: Search) =>
  new SearchEnded(
    search.id,
    search.workspaceId,
    'finished',
    search.stopReason ?? 'turned-off',
    null,
    [],
  );

// Another search's pick at the same station, as #1085 of search A.
const OTHER = ConfigPullRequestId.of('pr_other');

// owner: the search whose pick it is, when the test has it; else another search's.
const otherPicked = (search: Search, owner?: Search): ConfigPullRequest =>
  ConfigPullRequest.pick({
    id: OTHER,
    searchId: owner?.id ?? SearchId.of('search_other'),
    candidateId: owner ? FIX : CandidateId.of('candidate_other'),
    station: search.station,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('other'),
    lineKey: 'delivery',
    source: {
      repository: Repository.of('acme/platform'),
      path: 'teams/core/delivery.tf',
    },
    at: NOW,
    by: BY,
  });

const otherOpened = async (
  search: Search,
  owner?: Search,
): Promise<ConfigPullRequest> => {
  const opened = otherPicked(search, owner).open(
    {
      url: PullRequestUrl.of('https://github.com/acme/platform/pull/1085'),
      number: 1085,
      hostId: 1085,
      repository: Repository.of('acme/platform'),
      basedOn: search.seed.fingerprint,
      proposing: StationFingerprint.of('c'.repeat(64)),
    },
    later(6),
  );

  await pullRequests.add(opened);

  return opened;
};

const otherSettled = async (
  settle: (other: ConfigPullRequest) => ConfigPullRequest,
): Promise<void> => {
  const other = await pullRequests.find(OTHER);

  if (!other) {
    throw new Error('the other pull request is not stored');
  }

  await pullRequests.save(settle(other));
};

const otherMerged = () =>
  otherSettled((other) =>
    other.recordHostClose({ merged: true, at: later(7) }),
  );

// The subscriber that picks again hears what the other pull request raised as it merged, closed or failed.
const heard = async (): Promise<void> => {
  const subscriber = present(
    replaysSubscribers(partial<ReplaysReactions>({ picking: picking() })).find(
      (each) =>
        each.name === 'replays.pick-again-once-config-pull-request-settled',
    ),
  );

  for (const event of pullRequests.events.splice(0)) {
    if (subscriber.kinds.includes(event.kind)) {
      await subscriber.handle(event, { id: 'outbox_1', recordedAt: later(8) });
    }
  }
};

// The merged pull request changed these fields of the live config.
const liveAfterMerge = (fields: Block) => {
  const live = liveFrom(suppliers.configs);

  suppliers.configs.live = async () => {
    const read = await live();

    return {
      ...read,
      fingerprint: StationFingerprint.of('c'.repeat(64)),
      block: StationBlock.of({ ...read.block.value, ...fields }),
    };
  };
};

const pickOf = (search: Search) => memory.searches.get(search.id.value)?.pick;

const pendingAt = (search: Search) =>
  resultPendingAt(
    search.station.stationId,
    memory.searchRepository,
    pullRequests,
  );

const eventsOf = <T extends DomainEvent>(
  kind: new (...args: never[]) => T,
): T[] => memory.events.filter((each): each is T => each instanceof kind);

beforeEach(() => {
  judge = A_JUDGE;
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  pullRequests = new InMemoryConfigPullRequests();
  clockAt = NOW;
});

describe('a proven pick that finds another config pull request open at its station (R11-P1-104)', () => {
  it('waits for it, and picks once it merged, as a first pick opens its own', async () => {
    const search = await provenSearch();

    await otherOpened(search);
    await picking().searchEnded(ended(search));

    expect(pickOf(search)).toMatchObject({
      outcome: 'declined',
      reason: 'pull-request-open',
    });

    // Still open: the reconsider pass leaves it waiting, and the other pull request is the station's change, so no result is pending.
    memory.events.splice(0);
    await picking().reconsiderNow();

    expect(pickOf(search)).toMatchObject({ reason: 'pull-request-open' });
    expect(memory.events).toEqual([]);
    expect(await pendingAt(search)).toBe(false);

    await otherMerged();

    // Merged, but not yet picked again: a result is pending, so no new search starts before it.
    expect(await pendingAt(search)).toBe(true);

    await picking().pullRequestSettled(OTHER);

    expect(pickOf(search)).toMatchObject({
      outcome: 'picked',
      candidateId: FIX,
    });

    const picked = present(firstOf(eventsOf(SearchCandidatePicked)));

    expect(picked.candidateId).toEqual(FIX);

    await picking().candidatePicked(picked);

    expect((await pullRequests.forCandidate(search.id, FIX))?.current).toBe(
      'opening',
    );
  });

  it('picks a stranded decline from before this fix on the reconsider pass after deploy, once the other pull request merged, with no candidate kept', async () => {
    const search = await provenSearch();

    await otherOpened(search);
    await picking().searchEnded(ended(search));

    const proven = memory.searches.get(search.id.value);
    const proofs = proven?.pick?.proofs;

    // As the release before kept it: the reason and its proofs.
    memory.searches.set(
      search.id.value,
      search.picked({
        outcome: 'declined',
        reason: 'pull-request-open',
        proofs,
      }),
    );
    await otherMerged();
    // The merge changed only a field the fix leaves alone.
    liveAfterMerge({ tools: ['checks'] });
    memory.events.splice(0);

    await picking().reconsiderNow();

    expect(pickOf(search)).toMatchObject({
      outcome: 'picked',
      candidateId: FIX,
    });
    expect(eventsOf(SearchCandidatePicked)).toHaveLength(1);
  });

  it('declines as live-changed, and tells it, when the merged pull request changed a field the fix writes', async () => {
    const search = await provenSearch();

    await otherOpened(search);
    await picking().searchEnded(ended(search));
    await otherMerged();
    liveAfterMerge({ prompt: 'Build it. Use bash once.' });
    memory.events.splice(0);

    await picking().pullRequestSettled(OTHER);

    expect(pickOf(search)).toMatchObject({
      outcome: 'declined',
      reason: 'live-changed',
    });
    expect(eventsOf(SearchPickDeclined).map((each) => each.reason)).toEqual([
      'live-changed',
    ]);
    expect(eventsOf(SearchCandidatePicked)).toEqual([]);
  });

  it('withdraws a pick whose config pull request had not opened when another opened first, waits, and picks again once that one merged', async () => {
    const search = await provenSearch();

    await picking().searchEnded(ended(search));

    const picked = present(firstOf(eventsOf(SearchCandidatePicked)));

    await otherOpened(search);
    await picking().candidatePicked(picked);

    expect(pickOf(search)).toMatchObject({
      outcome: 'declined',
      reason: 'pull-request-open',
    });
    expect(await pullRequests.forCandidate(search.id, FIX)).toBeNull();

    memory.events.splice(0);
    await otherMerged();
    // The old news once more, now that the station is free: the pick was taken back.
    await picking().candidatePicked(picked);

    expect(await pullRequests.forCandidate(search.id, FIX)).toBeNull();

    await heard();

    expect(pickOf(search)).toMatchObject({
      outcome: 'picked',
      candidateId: FIX,
    });

    await picking().candidatePicked(
      present(firstOf(eventsOf(SearchCandidatePicked))),
    );

    expect((await pullRequests.forCandidate(search.id, FIX))?.current).toBe(
      'opening',
    );
  });

  it.each([
    [
      'closed unmerged',
      (other: ConfigPullRequest) =>
        other.recordHostClose({ merged: false, at: later(7) }),
      otherOpened,
    ],
    [
      'failed to open',
      (other: ConfigPullRequest) =>
        other.failed(
          ConfigPullRequestReason.of({
            code: 'base-changed',
            message: '`prompt` changed in the repository.',
          }),
          later(7),
        ),
      async (search: Search) => {
        const opening = otherPicked(search);

        await pullRequests.add(opening);

        return opening;
      },
    ],
  ])(
    'picks again on the live config once the other pull request %s',
    async (_, settle, open) => {
      const search = await provenSearch();

      await open(search);
      await picking().searchEnded(ended(search));

      expect(pickOf(search)).toMatchObject({ reason: 'pull-request-open' });

      pullRequests.events.splice(0);
      await otherSettled(settle);
      await heard();

      expect(pickOf(search)).toMatchObject({
        outcome: 'picked',
        candidateId: FIX,
      });
    },
  );

  it('picks again when Spotlight cannot read the live config, as the station still is on its line', async () => {
    const search = await provenSearch();

    await otherOpened(search);
    await picking().searchEnded(ended(search));
    await otherMerged();
    suppliers.configs.live = async () => null;

    await picking().pullRequestSettled(OTHER);

    expect(pickOf(search)).toMatchObject({
      outcome: 'picked',
      candidateId: FIX,
    });
  });

  describe('at station 4f8dd738, whose searches ran into each other (R11-P1-105)', () => {
    // Spotlight picks for a search when it ends.
    const decided = async (search: Search): Promise<void> => {
      clockAt = search.endedAt ?? NOW;
      await picking().searchEnded(ended(search));
    };
    // 68871d5b: a search which started while the first one ran, finished first, and picked; its config pull request is the other one.
    const bashSearch = async (): Promise<Search> => {
      const bash = await provenSearch({
        id: 'search_bash',
        at: AT('18:08'),
        endsAt: AT('21:25'),
      });

      await decided(bash);

      expect(pickOf(bash)).toMatchObject({ outcome: 'picked' });

      await otherOpened(bash, bash);

      return bash;
    };
    // 4016e646: it started first, waited for its gate (a) until late, proved its fix, and found the other config pull request open.
    const openapiSearch = async (): Promise<Search> => {
      const openapi = await provenSearch({
        id: 'search_openapi',
        at: AT('12:34'),
        endsAt: AT('22:44'),
      });

      await decided(openapi);

      expect(pickOf(openapi)).toMatchObject({ reason: 'pull-request-open' });

      return openapi;
    };
    // A search of the station that started after it declined, and found the other config pull request open too.
    const laterSearch = async (): Promise<Search> => {
      const later = await provenSearch({
        id: 'search_later',
        at: AT('23:00'),
        endsAt: AT('23:30'),
      });

      await decided(later);

      return later;
    };

    // Signals that read gate (a) of a pattern search as proven, failed, or not yet.
    const gatesReading = (
      read: 'proven' | 'failed' | 'unread',
    ): SignalledReplays => {
      const tally =
        read === 'proven'
          ? { wins: 12, losses: 0, ties: 0 }
          : { wins: 0, losses: 12, ties: 0 };

      // A pick reads no other signals.
      return partial<SignalledReplays>({
        gatesOf: async () =>
          read === 'unread'
            ? null
            : {
                screens: new Map([[FIX.value, FIX_SCREEN]]),
                gates: new Map([
                  [
                    FIX.value,
                    {
                      ...signTestOf(tally, 1),
                      searchedDrop: 1,
                      heldOutDrop: read === 'proven' ? 1 : 0,
                      fitted: true,
                    },
                  ],
                ]),
              },
      });
    };
    // A search of another pattern, at the station, that proved its fix and found the other config pull request open, before 4016e646 did.
    const patternSearch = async (id: string): Promise<Search> => {
      const search = await provenSearch({
        id,
        at: AT('10:00'),
        endsAt: AT('11:00'),
        aim: (set) =>
          PatternAim.of({
            code: '{"mode":"failing-tool-call","failure":"curl"}',
            shows: 'The run calls curl, and the call fails',
            gate: 'yes',
            tasks: set.entries.slice(0, 3).map((each) => each.taskId),
            runs: [],
          }),
      });

      clockAt = AT('11:00');
      await picking(gatesReading('proven')).searchEnded(ended(search));

      expect(pickOf(search)).toMatchObject({ reason: 'pull-request-open' });

      return search;
    };

    it('picks again the long-waiting search, not one that started before it declined and settled before, and is pending until its config pull request opens', async () => {
      await bashSearch();

      const openapi = await openapiSearch();

      // A result is to come at the station, so no new search starts, and supersedes it, before it is picked again.
      await otherMerged();
      expect(await pendingAt(openapi)).toBe(true);
      memory.events.splice(0);
      clockAt = AT('23:50');

      await picking().pullRequestSettled(OTHER);

      expect(pickOf(openapi)).toMatchObject({
        outcome: 'picked',
        candidateId: FIX,
        repicked: true,
        decidedAt: AT('23:50'),
      });
      expect(eventsOf(SearchPickDeclined)).toEqual([]);
      // Made again, but not the newest search: its config pull request is still to open.
      expect(await pendingAt(openapi)).toBe(true);

      await picking().candidatePicked(
        present(firstOf(eventsOf(SearchCandidatePicked))),
      );

      expect((await pullRequests.forCandidate(openapi.id, FIX))?.current).toBe(
        'opening',
      );
      expect(pickOf(openapi)).not.toHaveProperty('repicked');
    });

    it('picks again the waiting search that declined last, of two that waited at once', async () => {
      // It started after the first one but declined before it: the first one has the newer result.
      const bash = await provenSearch({
        id: 'search_bash',
        at: AT('18:08'),
        endsAt: AT('21:25'),
      });

      await otherOpened(bash);
      await decided(bash);

      expect(pickOf(bash)).toMatchObject({ reason: 'pull-request-open' });

      const openapi = await openapiSearch();

      memory.events.splice(0);
      await otherMerged();
      await picking().reconsiderNow();

      expect(pickOf(openapi)).toMatchObject({ outcome: 'picked' });
      expect(pickOf(bash)).toMatchObject({ reason: 'superseded' });
      expect(
        eventsOf(SearchCandidatePicked).map((each) => each.searchId.value),
      ).toEqual(['search_openapi']);
    });

    it('ends the waiting search as superseded once a search that started after it declined has a result, and leaves it so however often it looks again', async () => {
      await bashSearch();

      const openapi = await openapiSearch();
      const later = await laterSearch();

      expect(pickOf(later)).toMatchObject({ reason: 'pull-request-open' });

      memory.events.splice(0);
      clockAt = AT('23:50');
      await otherMerged();

      await picking().pullRequestSettled(OTHER);

      expect(pickOf(openapi)).toMatchObject({
        outcome: 'declined',
        reason: 'superseded',
      });
      expect(pickOf(later)).toMatchObject({ outcome: 'picked' });
      expect(eventsOf(SearchPickDeclined).map((each) => each.reason)).toEqual([
        'superseded',
      ]);

      // No loop: it stays superseded.
      await picking().reconsiderNow();
      await picking().pullRequestSettled(OTHER);

      expect(eventsOf(SearchPickDeclined)).toHaveLength(1);
      expect(eventsOf(SearchCandidatePicked)).toHaveLength(1);
    });

    it('holds the waiting pick while a search that started after it declined runs, and picks it again once that one stopped without a result', async () => {
      await bashSearch();

      const openapi = await openapiSearch();
      const running = aSearch({ id: 'search_running', at: AT('23:00') });

      memory.searches.set(running.id.value, running);
      memory.events.splice(0);
      await otherMerged();

      await picking().pullRequestSettled(OTHER);

      // Neither picked again nor superseded: it looks again once that one ends.
      expect(pickOf(openapi)).toMatchObject({ reason: 'pull-request-open' });
      expect(memory.events).toEqual([]);

      const stopped = running.turnOff(AT('23:05'));

      stopped.pullEvents();
      memory.searches.set(running.id.value, stopped);

      await picking().reconsiderNow();

      expect(pickOf(openapi)).toMatchObject({
        outcome: 'picked',
        candidateId: FIX,
      });
    });

    it('picks again, after deploy, a search superseded by mistake for one that started before it declined, and opens its config pull request', async () => {
      await bashSearch();

      const openapi = await openapiSearch();
      const proofs = pickOf(openapi)?.proofs;

      await otherMerged();

      // As the release before left it: superseded on the newest start, with no time of its own.
      const mistaken = openapi.picked({
        outcome: 'declined',
        reason: 'superseded',
        ...(proofs ? { proofs } : {}),
      });

      mistaken.pullEvents();
      memory.searches.set(openapi.id.value, mistaken);
      memory.events.splice(0);

      expect(await pendingAt(openapi)).toBe(true);

      await picking().reconsiderNow();

      expect(pickOf(openapi)).toMatchObject({
        outcome: 'picked',
        candidateId: FIX,
      });

      await picking().candidatePicked(
        present(firstOf(eventsOf(SearchCandidatePicked))),
      );

      expect((await pullRequests.forCandidate(openapi.id, FIX))?.current).toBe(
        'opening',
      );

      // Picked, it is not looked at again.
      memory.events.splice(0);
      await picking().reconsiderNow();

      expect(memory.events).toEqual([]);
    });

    it('never looks again at a pick superseded since R11-P1-105, nor reads the station for it', async () => {
      await bashSearch();

      const openapi = await openapiSearch();
      const superseded = present(
        memory.searches.get(openapi.id.value),
      ).superseded(AT('23:50'));

      superseded.pullEvents();
      memory.searches.set(openapi.id.value, superseded);
      await otherMerged();
      memory.events.splice(0);

      const readAll = memory.searchRepository.picksAtStation;
      let reads = 0;

      memory.searchRepository.picksAtStation = async (stationId) => {
        reads += 1;
        return readAll(stationId);
      };

      await picking().reconsiderNow();

      expect(pickOf(openapi)).toMatchObject({ reason: 'superseded' });
      expect(memory.events).toEqual([]);
      expect(reads).toBe(0);
    });

    // Reconsiders the station each hour from one time to another, as the hourly pass does.
    const hourlyPasses = async (
      from: Date,
      to: Date,
      signals: SignalledReplays = signalsShowing(),
    ): Promise<void> => {
      for (let at = from.getTime(); at <= to.getTime(); at += HOUR) {
        clockAt = new Date(at);
        await picking(signals).reconsiderNow();
      }
    };
    const after = (ms: number): Date => new Date(AT('23:50').getTime() + ms);

    it('keeps a waiting pick while making it again fails for less than 3 days, and picks it once the error cleared', async () => {
      await bashSearch();

      const openapi = await openapiSearch();

      await otherMerged();
      // Its seed candidate cannot be read: the pick again fails while that lasts.
      const seed = present(memory.candidates.get('candidate_live'));

      memory.candidates.delete('candidate_live');
      await hourlyPasses(after(0), after(3 * DAY - HOUR));

      expect(pickOf(openapi)).toMatchObject({
        reason: 'pull-request-open',
        repickFailure: { since: AT('23:50'), lastingSince: AT('23:50') },
      });
      expect(await pendingAt(openapi)).toBe(true);

      memory.candidates.set('candidate_live', seed);
      await hourlyPasses(after(3 * DAY), after(3 * DAY));

      expect(pickOf(openapi)).toMatchObject({
        outcome: 'picked',
        candidateId: FIX,
      });
      expect(pickOf(openapi)).not.toHaveProperty('repickFailure');
    });

    it('ends a waiting pick it could not make again for 3 days, so the station takes new searches again', async () => {
      await bashSearch();

      const openapi = await openapiSearch();

      await otherMerged();
      // Its seed candidate is gone: the pick again fails each time.
      memory.candidates.delete('candidate_live');
      await hourlyPasses(after(0), after(3 * DAY - HOUR));
      memory.events.splice(0);
      await hourlyPasses(after(3 * DAY), after(3 * DAY));

      expect(pickOf(openapi)).toMatchObject({
        reason: 'repick-failed',
        decidedAt: after(3 * DAY),
      });
      expect(eventsOf(SearchPickDeclined).map((each) => each.reason)).toEqual([
        'repick-failed',
      ]);
      expect(await pendingAt(openapi)).toBe(false);
    });

    it('counts failed tries from the start again after another config pull request stayed open for 3 days, so the first error after it does not end the pick', async () => {
      await bashSearch();

      const openapi = await openapiSearch();

      await otherMerged();
      memory.candidates.delete('candidate_live');
      await hourlyPasses(after(0), after(0));

      // Another config pull request is open for 3 days: no turn, no try.
      const openAtStation = pullRequests.openAtStation.bind(pullRequests);

      pullRequests.openAtStation = async () => true;
      await hourlyPasses(after(HOUR), after(3 * DAY + HOUR));
      pullRequests.openAtStation = openAtStation;
      await hourlyPasses(after(3 * DAY + 2 * HOUR), after(3 * DAY + 2 * HOUR));

      expect(pickOf(openapi)).toMatchObject({
        reason: 'pull-request-open',
        repickFailure: { since: after(3 * DAY + 2 * HOUR) },
      });
      expect(await pendingAt(openapi)).toBe(true);
    });

    it('counts errors that clear by themselves for 14 days, so a station that waits on them still gets an end: unread signals, or a change saved first', async () => {
      await bashSearch();

      const waiting = await patternSearch('search_pattern');
      const save = memory.searchRepository.save;

      await otherMerged();
      // A change saved first: the try is not saved, and neither is its count.
      memory.searchRepository.save = async () => {
        throw new SearchVersionConflictError(waiting.id.value);
      };
      await hourlyPasses(after(0), after(0), gatesReading('proven'));
      memory.searchRepository.save = save;

      expect(pickOf(waiting)).not.toHaveProperty('repickFailure');

      await hourlyPasses(
        after(0),
        after(14 * DAY - HOUR),
        gatesReading('unread'),
      );

      expect(pickOf(waiting)).toMatchObject({
        reason: 'pull-request-open',
        repickFailure: { since: AT('23:50') },
      });
      expect(pickOf(waiting)?.repickFailure).not.toHaveProperty('lastingSince');

      await hourlyPasses(
        after(14 * DAY),
        after(14 * DAY),
        gatesReading('unread'),
      );

      expect(pickOf(waiting)).toMatchObject({ reason: 'repick-failed' });
    });

    it('stamps a pick superseded by mistake that a newer search outranks after all, so it is not looked at again', async () => {
      await bashSearch();

      const openapi = await openapiSearch();
      const proofs = pickOf(openapi)?.proofs;
      // As the release before left it: superseded, with no time of its own.
      const mistaken = openapi.picked({
        outcome: 'declined',
        reason: 'superseded',
        ...(proofs ? { proofs } : {}),
      });

      mistaken.pullEvents();
      memory.searches.set(openapi.id.value, mistaken);

      const later = await laterSearch();

      await otherMerged();
      clockAt = AT('23:50');
      await picking().reconsiderNow();

      expect(pickOf(later)).toMatchObject({ outcome: 'picked' });
      expect(pickOf(openapi)).toMatchObject({
        reason: 'superseded',
        decidedAt: AT('23:50'),
      });
      expect(
        (await memory.searchRepository.repickCandidates()).map(
          (each) => each.searchId.value,
        ),
      ).not.toContain(openapi.id.value);
    });

    it('gives the next pick its turn in the same pass, once the turn before ended in another decline', async () => {
      await bashSearch();

      // Another pattern, which decided first: its turn comes first.
      const other = await patternSearch('search_other_pattern');
      const openapi = await openapiSearch();

      await otherMerged();
      memory.events.splice(0);
      clockAt = AT('23:50');
      // Gate (a) of the other pattern fails now.
      await picking(gatesReading('failed')).pullRequestSettled(OTHER);

      expect(pickOf(other)).toMatchObject({ outcome: 'declined' });
      expect(pickOf(other)).not.toMatchObject({ reason: 'pull-request-open' });
      expect(pickOf(openapi)).toMatchObject({
        outcome: 'picked',
        candidateId: FIX,
      });
    });
  });

  it('reopens gate (a) on new tasks once the other pull request merged, when its own tasks cannot decide the fix and the line waits for new ones', async () => {
    suppliers.lines.search = searchesOn(true);
    const search = await provenSearch({
      aim: PATTERN_OF_THREE,
    });

    await otherOpened(search);
    // As the first round left it: the pick waits for the other pull request.
    const waiting = search.picked({
      outcome: 'declined',
      reason: 'pull-request-open',
    });

    waiting.pullEvents();
    memory.searches.set(search.id.value, waiting);
    await otherMerged();
    memory.events.splice(0);

    await picking(UNDECIDED).pullRequestSettled(OTHER);

    const reopened = present(memory.searches.get(search.id.value));

    expect(reopened.pick).toBeNull();
    expect(reopened.waitsForGateTasks).toBe(true);
    expect(reopened.gate?.isReopened).toBe(true);
    expect(reopened.gate?.keep).toEqual([FIX]);
    expect(reopened.goesToCanary).toBe(false);
    expect(eventsOf(SearchCandidatePicked)).toEqual([]);
    expect(eventsOf(SearchPickDeclined)).toEqual([]);
  });

  it.each([
    ['searches were turned off', 'turned-off'],
    ['the team set another judge', 'judge-changed'],
  ] as const)(
    'waits for no new tasks when %s after it finished, and says so',
    async (_what, why) => {
      const search = await provenSearch({ aim: PATTERN_OF_THREE });

      suppliers.lines.search = searchesOn(why !== 'turned-off');
      if (why === 'judge-changed') {
        judge = ANOTHER_JUDGE;
      }
      memory.events.splice(0);

      await picking(UNDECIDED).searchEnded(ended(search));

      const stopped = present(memory.searches.get(search.id.value));

      expect(stopped.current).toBe('finished');
      expect(stopped.runsReplays).toBe(false);
      expect(stopped.gateStoppedFor).toBe(why);
      expect(stopped.pick).toMatchObject({
        outcome: 'declined',
        reason: 'inconclusive',
      });
      expect(eventsOf(SearchCandidatePicked)).toEqual([]);
      expect(eventsOf(SearchPickDeclined)).toHaveLength(1);
    },
  );

  it.each([
    ['searches were turned off', 'turned-off'],
    ['the team set another judge', 'judge-changed'],
  ] as const)(
    'waits for no new tasks when %s while its pick waited for another pull request',
    async (_what, why) => {
      const search = await provenSearch({ aim: PATTERN_OF_THREE });

      await otherOpened(search);

      const waiting = search.picked({
        outcome: 'declined',
        reason: 'pull-request-open',
      });

      waiting.pullEvents();
      memory.searches.set(search.id.value, waiting);
      suppliers.lines.search = searchesOn(why !== 'turned-off');
      if (why === 'judge-changed') {
        judge = ANOTHER_JUDGE;
      }
      await otherMerged();
      memory.events.splice(0);

      await picking(UNDECIDED).pullRequestSettled(OTHER);

      const stopped = present(memory.searches.get(search.id.value));

      expect(stopped.runsReplays).toBe(false);
      expect(stopped.gateStoppedFor).toBe(why);
      expect(stopped.pick).toMatchObject({
        outcome: 'declined',
        reason: 'inconclusive',
      });
      expect(eventsOf(SearchCandidatePicked)).toEqual([]);
      expect(eventsOf(SearchPickDeclined)).toHaveLength(1);
    },
  );

  // An older decline as not proven, whose gate could not decide.
  const undecidedDecline = async (): Promise<Search> => {
    const search = await provenSearch({ aim: PATTERN_OF_THREE });
    const declined = search.picked({
      outcome: 'declined',
      reason: 'pattern-not-proven',
      proofs: [
        {
          candidateId: FIX,
          pattern: UNDECIDED_GATE,
          control: partial<CandidateProof['control']>({}),
        },
      ],
    });

    declined.pullEvents();
    memory.searches.set(search.id.value, declined);

    return declined;
  };

  it.each([
    ['searches are off', 'turned-off'],
    ['the team set another judge', 'judge-changed'],
  ] as const)(
    'leaves an older undecided decline as it was said when %s, without scoring its replays again',
    async (_what, why) => {
      const declined = await undecidedDecline();
      let scored = 0;

      suppliers.lines.search = searchesOn(why !== 'turned-off');
      if (why === 'judge-changed') {
        judge = ANOTHER_JUDGE;
      }
      await picking(
        partial<SignalledReplays>({
          gatesOf: (...of) => {
            scored += 1;
            return UNDECIDED.gatesOf(...of);
          },
        }),
      ).reconsiderNow();

      expect(memory.searches.get(declined.id.value)).toBe(declined);
      expect(scored).toBe(0);
    },
  );

  it('reopens the gate of an older undecided decline once searches are on again', async () => {
    const declined = await undecidedDecline();

    suppliers.lines.search = searchesOn(false);
    await picking(UNDECIDED).reconsiderNow();

    expect(memory.searches.get(declined.id.value)).toBe(declined);

    suppliers.lines.search = searchesOn(true);
    await picking(UNDECIDED).reconsiderNow();

    expect(memory.searches.get(declined.id.value)?.waitsForGateTasks).toBe(
      true,
    );
  });
});
