import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type {
  SearchNotice,
  StationNotice,
  StationNoticeKey,
} from '@replays/application/ports/search-notices.port';
import { NoticeSearchResults } from '@replays/application/services/notice-search-results.service';
import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import {
  CLOCK,
  calibrationsFor,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  TRANSACTION,
  signalsShowing,
  QUIET,
} from '@replays/application/services/replays.fake-spec';
import { SearchFindings } from '@replays/application/services/search-findings.service';
import { SearchSchedules } from '@replays/application/services/search-schedules.service';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { ConfigPullRequestUnblocked } from '@replays/domain/events/config-pull-request-unblocked.event';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { StationSearchSkipped } from '@replays/domain/events/station-search-skipped.event';
import {
  aBudget,
  aSearch,
  aSet,
  BY,
  candidateOf,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  measuresOf,
  NOW,
  runIds,
  SEARCH_ID,
  STATION,
  searchRunIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import type { BorderlineWarning } from '@replays/domain/services/calibration-status';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SEARCH_SKIP_REASONS } from '@replays/domain/value-objects/search-skip-reason';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let pullRequests: InMemoryConfigPullRequests;
let noticed: SearchNotice[];
let advised: StationNotice[];
let endedAdvice: { readonly about: string; readonly at: Date }[];
let caveat: BorderlineWarning | null;

const caveats = { caveatAt: async () => caveat };

const notices = {
  notify: async (notice: SearchNotice) => {
    noticed.push(notice);
  },
  advise: async (notice: StationNotice) => {
    advised.push(notice);
  },
  adviseUntilEnded: async (notice: StationNotice) => {
    advised.push(notice);
  },
  endAdvice: async ({ about }: StationNoticeKey, at: Date) => {
    endedAdvice.push({ about, at });
  },
};

const noticing = () =>
  new NoticeSearchResults(
    memory.searchRepository,
    pullRequests,
    memory.candidateRepository,
    memory.replayRepository,
    new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    ),
    new SearchFindings(suppliers.trialableRuns),
    suppliers.lines,
    notices,
    caveats,
  );

const picking = () =>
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
    signalsShowing(),
    suppliers.lines,
    new SearchThresholds(
      memory.setRepository,
      suppliers.lines,
      calibrationsFor(memory, suppliers),
    ),
    suppliers.configs,
    judgesReading(),
    IDS,
    CLOCK,
    TRANSACTION,
    QUIET,
  );

const finishedWithNothing = (requestedBy?: string): Search =>
  aSearch({
    set: aSet(10),
    ...(nonEmpty(requestedBy) ? { requestedBy } : {}),
  }).recordReplayEndState(
    ReplayId.of('replay_seed'),
    'ceiling-reached',
    { spent: Money.of(1, 'USD'), unpriced: 0 },
    NOW,
    searchRunIds(),
    true,
    true,
  );

const withOtherCandidate = (): Search => {
  const runIds = searchRunIds();
  const taken = aSearch({ set: aSet(10), requestedBy: 'user_asking' })
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      { spent: Money.of(1, 'USD'), unpriced: 0 },
      NOW,
      runIds,
      true,
    )
    .requestsTaken(() => ReplayId.of('replay_asked'), NOW, runIds)
    .recordReplayEndState(
      ReplayId.of('replay_asked'),
      'finished',
      { spent: Money.of(1, 'USD'), unpriced: 0 },
      NOW,
      runIds,
      false,
    );
  const run = taken.activeRun;

  if (!run) {
    throw new Error('the search wants no agent iteration');
  }

  return taken.acceptProposal(
    run,
    {
      candidateId: CandidateId.of('candidate_other'),
      name: CandidateName.searched('other'),
      replayId: ReplayId.of('replay_other'),
    },
    null,
  );
};

const ended = (search: Search, state: 'finished' | 'stopped') =>
  new SearchEnded(
    search.id,
    search.workspaceId,
    state,
    search.stopReason ?? 'turned-off',
    null,
    [],
  );

const pullRequestOf = (search: Search, source = true) =>
  ConfigPullRequest.pick({
    id: ConfigPullRequestId.of('pr_1'),
    searchId: search.id,
    candidateId: CandidateId.of('candidate_one'),
    station: STATION,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('one'),
    lineKey: 'delivery',
    source: source
      ? {
          repository: Repository.of('acme/platform'),
          path: 'teams/core/delivery.tf',
        }
      : null,
    at: NOW,
    by: BY,
  });

const checksAs = (state: 'passed' | 'skipped') =>
  ChangeChecks.of([
    {
      repository: 'api',
      state,
      skip: state === 'skipped' ? 'checkout-failed' : null,
      failedAt: [],
      spent: ModelSpent.of([], 0),
    },
  ]);

const verdictOf = (passes: boolean) =>
  JudgeVerdict.of({
    claimResults: [passes, passes],
    claims: [...JUDGE.claims],
    passThreshold: 1,
    model: 'judge/model',
    reference: true,
    reasons: [],
    guidance: null,
  });

const judgedRuns = (
  replay: Replay,
  runs: readonly { checks: 'passed' | 'skipped'; passes: boolean }[],
): Replay => {
  const reserved = replay.reserving(slots(runs.length), runIds(), new Date());

  return runs.reduce((built, each, at) => {
    const run = present(itemAt(reserved.entries, at)?.run);

    return built
      .confirm(run, FINGERPRINT, NOW)
      .recordRunEnd(run, endOf('completed'))
      .measure(run, measuresOf(0.05), later(61_000))
      .recordReview(run, checksAs(each.checks), null, later(62_000))
      .recordVerdict(run, verdictOf(each.passes), later(63_000));
  }, reserved);
};

const ceilingReachedOnCalibration = async (): Promise<Search> => {
  const set = aSet(10);
  const runs = searchRunIds();
  const search = aSearch({
    set,
    requestedBy: 'user_asking',
    calibrates: true,
    budget: aBudget({ ceiling: 40 }),
  })
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      { spent: Money.of(1.5, 'USD'), unpriced: 0 },
      NOW,
      runs,
      true,
    )
    .requestsTaken(() => ReplayId.of('replay_asked'), NOW, runs)
    .recordReplayEndState(
      ReplayId.of('replay_asked'),
      'ceiling-reached',
      { spent: Money.of(0.1, 'USD'), unpriced: 0 },
      NOW,
      runs,
      false,
    );
  const seed = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of('replay_seed'),
    set: set.snapshot,
    candidate: candidateOf('live', 'candidate_live', JUDGE, 'npm test')
      .asReplayed,
    baseline: true,
    ceiling: Money.ceiling(2, 'USD'),
    at: NOW,
    by: BY,
    searchId: SEARCH_ID,
    repeats: 3,
    calibration: true,
  });
  const asked = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of('replay_asked'),
    set: set.snapshot,
    candidate: candidateOf('searched', 'candidate_asked', JUDGE, 'npm test')
      .asReplayed,
    baseline: false,
    ceiling: Money.ceiling(0.1, 'USD'),
    at: NOW,
    by: BY,
    searchId: SEARCH_ID,
    runSubset: search.split.searchedRuns,
  });

  await memory.replayRepository.add(
    judgedRuns(
      seed,
      seed.entries.map(() => ({ checks: 'skipped', passes: false })),
    ),
  );
  await memory.replayRepository.add(
    judgedRuns(asked, [
      { checks: 'passed', passes: true },
      { checks: 'skipped', passes: true },
    ]),
  );

  return search;
};

beforeEach(() => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  pullRequests = new InMemoryConfigPullRequests();
  noticed = [];
  advised = [];
  endedAdvice = [];
  caveat = null;
});

describe('PickSearchCandidates', () => {
  it('declines a finished search with no held-out candidate, once, and tells nobody', async () => {
    const search = finishedWithNothing();

    expect(search.current).toBe('finished');
    await memory.searchRepository.add(search);
    await memory.candidateRepository.add(candidateOf('live'));
    memory.events.splice(0);

    await picking().searchEnded(ended(search, 'finished'));
    await picking().searchEnded(ended(search, 'finished'));

    const declined = memory.events.filter(
      (each) => each instanceof SearchPickDeclined,
    );

    expect(memory.searches.get(search.id.value)?.pick).toEqual({
      outcome: 'declined',
      reason: 'no-candidate',
      proofs: [],
      decidedAt: NOW,
    });
    expect(declined).toHaveLength(1);

    await noticing().pickDeclined(declined[0]);

    expect(noticed).toEqual([]);
    expect(advised).toEqual([]);
  });

  it('declines a finished search whose station is gone from its line', async () => {
    const search = finishedWithNothing();

    await memory.searchRepository.add(search);
    await memory.candidateRepository.add(candidateOf('live'));
    suppliers.lines.station = async () => null;
    await picking().searchEnded(ended(search, 'finished'));

    expect(memory.searches.get(search.id.value)?.pick).toEqual({
      outcome: 'declined',
      reason: 'station-gone',
      proofs: [],
      decidedAt: NOW,
    });
  });

  it('picks nothing for a stopped search', async () => {
    const search = aSearch({ set: aSet(10) }).turnOff(NOW);

    await memory.searchRepository.add(search);
    memory.events.splice(0);
    await picking().searchEnded(ended(search, 'stopped'));

    expect(memory.searches.get(search.id.value)?.pick).toBeNull();
    expect(memory.events).toEqual([]);
  });
});

describe('NoticeSearchResults', () => {
  it('tells the team once the config pull request opened, with the change, the held-out gain and the pull request to review', async () => {
    const search = finishedWithNothing();
    const opening = pullRequestOf(search);

    await memory.searchRepository.add(search);
    await memory.candidateRepository.add(
      candidateOf('searched', 'candidate_one'),
    );
    await pullRequests.add(opening);

    const url = PullRequestUrl.of('https://github.com/acme/platform/pull/7');

    await noticing().pullRequestOpened(
      new ConfigPullRequestOpened(
        opening.id,
        STATION.workspaceId,
        STATION.teamId,
        STATION.stationId,
        StationFingerprint.of('e'.repeat(64)),
        url,
        later(5),
      ),
    );

    expect(noticed).toEqual([
      {
        workspaceId: STATION.workspaceId,
        teamId: STATION.teamId,
        searchId: search.id,
        addressee: null,
        lineId: STATION.lineId,
        stationId: STATION.stationId,
        about: 'result',
        pullRequest: 'https://github.com/acme/platform/pull/7',
        headline:
          'Spotlight opened a config pull request for the Build station',
        points: [
          'Candidate one changes prompt.',
          'Held-out gain: not measured',
        ],
      },
    ]);
  });

  it('says the station is calibrated with a caveat when its pull request opened (DOP-49)', async () => {
    const search = finishedWithNothing();
    const opening = pullRequestOf(search);

    caveat = {
      kind: 'replay-borderline',
      borderlines: [{ figure: 'success', count: 12, of: 18 }],
      minSuccess: 0.7,
      maxSentBackSuccess: 0.3,
      maxDiscordance: 0.2,
    };
    await memory.searchRepository.add(search);
    await memory.candidateRepository.add(
      candidateOf('searched', 'candidate_one'),
    );
    await pullRequests.add(opening);

    await noticing().pullRequestOpened(
      new ConfigPullRequestOpened(
        opening.id,
        STATION.workspaceId,
        STATION.teamId,
        STATION.stationId,
        StationFingerprint.of('e'.repeat(64)),
        PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
        later(5),
      ),
    );

    expect(noticed[0]?.points).toEqual([
      'Candidate one changes prompt.',
      'Held-out gain: not measured',
      'Calibrated with a caveat: the accepted side sits within sampling error of its bar (12 of 18 replays of first runs people accepted succeeded; Spotlight needs at least 70%). Spotlight searches the station anyway; its replay scores may track live runs less closely than the standard asks.',
    ]);
  });

  it('tells the team, and nobody in person, once the config pull request of a requested search opened', async () => {
    const search = finishedWithNothing('user_asking');
    const opening = pullRequestOf(search);

    await memory.searchRepository.add(search);
    await pullRequests.add(opening);
    await noticing().pullRequestOpened(
      new ConfigPullRequestOpened(
        opening.id,
        STATION.workspaceId,
        STATION.teamId,
        STATION.stationId,
        StationFingerprint.of('e'.repeat(64)),
        PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
        later(5),
      ),
    );

    expect(noticed.map((each) => each.addressee)).toEqual([null]);
  });

  it('tells the person who asked why no config pull request opened, and that the search ended before their change', async () => {
    const search = finishedWithNothing('user_asking');

    await memory.searchRepository.add(search);
    await noticing().requestersOfDecline(
      new SearchPickDeclined(search.id, search.workspaceId, 'no-candidate'),
    );

    expect(noticed).toMatchObject([
      {
        addressee: { value: 'user_asking' },
        about: 'result',
        pullRequest: null,
        headline:
          'Spotlight did not open a config pull request for the Build station',
        points: [
          'No candidate finished its replay of the searched tasks.',
          'Spotlight did not replay asked: the search reached its ceiling first.',
          'The replay of the live config stopped at the search ceiling.',
        ],
      },
    ]);
  });

  it('tells nobody of a pick that waited for another config pull request and ended as superseded: the newer search’s result is the one they get (R11-P1-104)', async () => {
    const search = finishedWithNothing('user_asking');

    await memory.searchRepository.add(search);
    await noticing().requestersOfDecline(
      new SearchPickDeclined(search.id, search.workspaceId, 'superseded'),
    );
    await noticing().pickDeclined(
      new SearchPickDeclined(search.id, search.workspaceId, 'superseded'),
    );

    expect(noticed).toEqual([]);
    expect(advised).toEqual([]);
  });

  it('tells the person who asked how the live config and their change scored, that checks did not run, and what calibration spent of its share', async () => {
    const search = await ceilingReachedOnCalibration();
    const searched = search.split.searchedRuns.length;

    await memory.searchRepository.add(search);
    await noticing().requestersOfDecline(
      new SearchPickDeclined(search.id, search.workspaceId, 'no-candidate'),
    );

    expect(noticed[0]?.points).toEqual([
      'No candidate finished its replay of the searched tasks.',
      `Live config: 0% success on ${searched} searched tasks.`,
      'Candidate asked: inconclusive: compared on 1 task (needs 5). It spent 0.10 USD, and its share of the ceiling was 0.10 USD.',
      'Checks did not run in 31 of 32 replayed runs: the checkout failed. A run without checks counts only when the judge fails it.',
      'Calibration of the live config replayed 10 tasks 3 times each. It spent 1.50 USD, and its share of the 40.00 USD search ceiling was 2.00 USD.',
    ]);
  });

  it('gives the same notice when the decline arrives twice, so the inbox keeps one', async () => {
    const search = finishedWithNothing('user_asking');
    const declined = new SearchPickDeclined(
      search.id,
      search.workspaceId,
      'no-candidate',
    );

    await memory.searchRepository.add(search);
    await noticing().requestersOfDecline(declined);
    await noticing().requestersOfDecline(declined);

    expect(noticed).toHaveLength(2);
    expect(noticed[1]).toEqual(noticed[0]);
  });

  it('leaves a candidate a hiding check flagged to a person: it tells the person who asked, and advises the team whoever asked', async () => {
    const search = withOtherCandidate();
    const declined = new SearchPickDeclined(
      search.id,
      search.workspaceId,
      'needs-a-person',
    );
    const flag =
      'Candidate other: It removes the tool `linear`, which the pattern it was asked to fix names. Removing it can hide the failure instead of fixing its cause.';

    await memory.searchRepository.add(search);
    await memory.candidateRepository.add(
      candidateOf('searched', 'candidate_other', null, null, FINGERPRINT, [
        {
          kind: 'removed-pattern-tool',
          verdict: 'needs-a-person',
          field: 'tools',
          quote: 'linear',
        },
      ]),
    );
    await noticing().requestersOfDecline(declined);
    await noticing().pickDeclined(declined);
    await noticing().leftToAPerson(declined);
    await noticing().leftToAPerson(
      new SearchPickDeclined(search.id, search.workspaceId, 'no-candidate'),
    );

    expect(noticed[0]?.points.slice(0, 2)).toEqual([
      'The best candidate may hide the failure instead of fixing it, so Spotlight leaves it to a person.',
      flag,
    ]);
    expect(advised).toMatchObject([
      {
        about: `needs a person ${search.id.value}`,
        headline:
          'A candidate for the Build station needs a person before it becomes a config change',
        points: [flag, expect.stringContaining('yourself')],
      },
    ]);
  });

  it('tells nobody of a declined search that nobody asked for', async () => {
    const search = finishedWithNothing();

    await memory.searchRepository.add(search);
    await noticing().requestersOfDecline(
      new SearchPickDeclined(search.id, search.workspaceId, 'no-candidate'),
    );

    expect(noticed).toEqual([]);
  });

  it('tells the person who asked when another candidate became the pull request, with how their change did', async () => {
    const search = withOtherCandidate();

    await memory.searchRepository.add(search);
    await noticing().requestersOfOtherPick(
      new SearchCandidatePicked(
        search.id,
        search.workspaceId,
        CandidateId.of('candidate_other'),
      ),
    );

    expect(noticed).toMatchObject([
      {
        addressee: { value: 'user_asking' },
        headline:
          'Spotlight opened a config pull request for another candidate of the Build station',
        points: [
          'Candidate other became the config pull request.',
          'Candidate asked: inconclusive: compared on 0 tasks (needs 5).',
        ],
      },
    ]);
  });

  it('tells nobody in person when the candidate they asked for became the pull request', async () => {
    const search = withOtherCandidate();

    await memory.searchRepository.add(search);
    await noticing().requestersOfOtherPick(
      new SearchCandidatePicked(
        search.id,
        search.workspaceId,
        CandidateId.of('candidate_asked'),
      ),
    );

    expect(noticed).toEqual([]);
  });

  it('tells the person who asked when the search stopped before a result', async () => {
    const search = aSearch({
      set: aSet(10),
      requestedBy: 'user_asking',
    }).turnOff(NOW);

    await memory.searchRepository.add(search);
    await noticing().requestersOfStop(ended(search, 'stopped'));

    expect(noticed).toMatchObject([
      {
        addressee: { value: 'user_asking' },
        points: [
          'A person turned off search for the station.',
          'Spotlight did not replay asked: the search ended first.',
        ],
      },
    ]);
  });

  it('tells the team when the config pull request could not be opened, with the reason', async () => {
    const search = finishedWithNothing();
    const failed = pullRequestOf(search, false);

    await memory.searchRepository.add(search);
    await pullRequests.add(failed);
    await noticing().pullRequestFailed(
      new ConfigPullRequestFailed(
        failed.id,
        STATION.workspaceId,
        present(failed.reason),
      ),
    );

    expect(noticed).toEqual([
      expect.objectContaining({
        headline:
          'Sorry, the config pull request for the Build station could not be opened',
        pullRequest: null,
        points: [
          'Candidate one changes the station config.',
          'Reason: Line delivery has no Terraform source. Please add a source block with repository and path to spotlight_line.',
        ],
      }),
    ]);
  });

  const ceilingRaise = () =>
    ConfigPullRequest.proposeCeiling({
      id: ConfigPullRequestId.of('pr_ceiling'),
      raise: present(
        CeilingRaise.of({
          ceiling: 'replay_check',
          onStation: false,
          written: Money.of(4, 'USD'),
          needed: Money.of(5.5, 'USD'),
        }),
      ),
      station: STATION,
      stationKey: 'build',
      lineKey: 'delivery',
      source: {
        repository: Repository.of('acme/infra'),
        path: 'teams/core.tf',
      },
      at: NOW,
      by: ChangeActor.spotlight(STATION.workspaceId),
    });

  it('tells the team in one short sentence that the pull request raising a ceiling could not be opened', async () => {
    const proposed = ceilingRaise();
    const reason = ConfigPullRequestReason.of({
      code: 'repository-unreachable',
      message:
        'Workspace is not connected to GitHub. Please connect it to access repositories.',
    });

    await pullRequests.add(proposed.failed(reason, NOW));
    await noticing().pullRequestFailed(
      new ConfigPullRequestFailed(proposed.id, STATION.workspaceId, reason),
    );

    expect(noticed).toEqual([]);
    expect(advised).toEqual([
      expect.objectContaining({
        stationId: STATION.stationId,
        about: 'ceiling raise failed pr_ceiling',
        headline:
          'Spotlight could not open the pull request to raise the replay check ceiling.',
        points: [
          'Reason: Workspace is not connected to GitHub. Please connect it to access repositories.',
          'Propose it again on the page of the station, or raise the ceiling in Terraform.',
        ],
      }),
    ]);
  });

  it('keeps the raw error of a raise that could not be opened out of the notice', async () => {
    const proposed = ceilingRaise();
    const reason = ConfigPullRequestReason.of({
      code: 'github-error',
      message: 'connect ECONNREFUSED 10.0.0.7:5432',
    });

    await pullRequests.add(proposed.failed(reason, NOW));
    await noticing().pullRequestFailed(
      new ConfigPullRequestFailed(proposed.id, STATION.workspaceId, reason),
    );

    expect(advised.map((each) => each.points)).toEqual([
      [
        'Reason: an unexpected error. Its text is in the logs of Spotlight.',
        'Propose it again on the page of the station, or raise the ceiling in Terraform.',
      ],
    ]);
  });

  const MISSING = ConfigPullRequestReason.of({
    code: 'file-missing',
    message:
      'File teams/core.tf not found on the default branch of acme/infra.',
  });

  const blockedEvent = (id: ConfigPullRequestId) =>
    new ConfigPullRequestBlocked(
      id,
      STATION.workspaceId,
      STATION.teamId,
      MISSING,
      NOW,
    );

  it('advises the team while a pick waits, and ends that advice with the wait', async () => {
    const search = finishedWithNothing();
    const blocked = pullRequestOf(search).blocked(MISSING, NOW);

    await memory.searchRepository.add(search);
    await pullRequests.add(blocked);
    await noticing().pullRequestBlocked(blockedEvent(blocked.id));

    expect(noticed).toEqual([]);
    expect(advised).toEqual([
      expect.objectContaining({
        about: 'waits for its file pr_1',
        headline:
          'The config pull request for the Build station waits for its file in the repository',
      }),
    ]);
    expect(endedAdvice).toEqual([]);

    await noticing().pullRequestUnblocked(
      new ConfigPullRequestUnblocked(blocked.id, STATION.workspaceId, NOW),
    );

    expect(endedAdvice).toEqual([
      { about: 'waits for its file pr_1', at: NOW },
    ]);
  });

  it('tells the team that the pull request raising a ceiling waits for its file', async () => {
    const blocked = ceilingRaise().blocked(MISSING, NOW);

    await pullRequests.add(blocked);
    await noticing().pullRequestBlocked(blockedEvent(blocked.id));

    expect(advised).toEqual([
      expect.objectContaining({
        about: 'waits for its file pr_ceiling',
        headline:
          'The pull request to raise the replay check ceiling waits for its file in the repository.',
        points: [
          'Spotlight opens it once the file lets it. It tries again when the line is applied or a pull request merges into the repository, and every hour, for up to 7 days.',
          'Reason: File teams/core.tf not found on the default branch of acme/infra.',
        ],
      }),
    ]);
  });

  it('does not say that a pull request waits once the wait is over', async () => {
    const failed = ceilingRaise().blocked(MISSING, NOW).liveMovedOn(NOW);

    await pullRequests.add(failed);
    await noticing().pullRequestBlocked(blockedEvent(failed.id));

    expect(advised).toEqual([]);
  });

  it('keeps the raw error of a failed config pull request out of the notice', async () => {
    const search = finishedWithNothing();
    const failed = pullRequestOf(search, false);
    const reason = ConfigPullRequestReason.of({
      code: 'github-error',
      message: 'connect ECONNREFUSED 10.0.0.7:5432',
    });

    await memory.searchRepository.add(search);
    await pullRequests.add(failed);
    await noticing().pullRequestFailed(
      new ConfigPullRequestFailed(failed.id, STATION.workspaceId, reason),
    );

    expect(noticed).toEqual([
      expect.objectContaining({
        points: [
          'Candidate one changes the station config.',
          'Reason: an unexpected error. Its text is in the logs of Spotlight.',
        ],
      }),
    ]);
  });

  it('advises the team only on the skips a person must fix, the ones that stop improvement', async () => {
    const skipped = (reason: StationSearchSkipped['reason']) =>
      new StationSearchSkipped(
        STATION.workspaceId,
        STATION.teamId,
        STATION.lineId,
        STATION.stationId,
        reason,
        NOW,
      );

    for (const reason of SEARCH_SKIP_REASONS) {
      await noticing().skipped(skipped(reason));
    }

    expect(advised.map((each) => each.about)).toEqual(
      [
        'no-agent',
        'ceiling-too-low',
        'noisy',
        'judge-unstable',
        'flaky-checks',
        'replay-off-live',
        'replay-uncalibrated',
        'control-underpowered',
        'source-drifted',
      ].map((reason) => `${reason} ${NOW.toISOString()}`),
    );
    expect(advised[0]).toMatchObject({
      headline: 'Spotlight cannot search the Build station',
      points: [
        'No runner can start the harness of the search agent.',
        'Please set a harness for the station, or an agent in its search policy.',
      ],
    });
  });
  it('says how often the judge agreed with itself, against the bar, and the least stable claims (DOP-75)', async () => {
    await noticing().skipped(
      new StationSearchSkipped(
        STATION.workspaceId,
        STATION.teamId,
        STATION.lineId,
        STATION.stationId,
        'judge-unstable',
        NOW,
        {
          warning: { kind: 'judge-unstable', agreement: 23 / 30, compared: 30 },
          claimFlips: [
            { claim: 'The note names the real files to change.', flipped: 4 },
            { claim: 'The note says how to test the change.', flipped: 3 },
          ],
        },
      ),
    );

    expect(advised).toEqual([
      expect.objectContaining({
        headline: 'Spotlight cannot search the Build station',
        points: [
          'The judge of the station does not give the same verdict twice for the same run. Calibration judged 30 runs twice, and the two verdicts agreed for 23 of them (77%). Spotlight needs at least 80%. The claims whose result changed most between the two verdicts: “The note names the real files to change.” in 4 runs; “The note says how to test the change.” in 3 runs.',
          'Please make the claims of the judge more exact.',
        ],
      }),
    ]);
  });
});

describe('SearchSchedules', () => {
  const schedules = () =>
    new SearchSchedules(
      memory.scheduleRepository,
      memory.searchRepository,
      suppliers.configs,
      TRANSACTION,
      CLOCK,
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    );

  beforeEach(async () => {
    await memory.scheduleRepository.add(
      StationSearchSchedule.create({
        station: STATION,
        setId: aSet().id,
        at: later(60_000),
      }).postponed(later(60_000)),
    );
  });

  it('looks again at once at the stations of a line that changed', async () => {
    await schedules().lineChanged(LineId.of('line_other'));

    expect(memory.schedules.get(STATION.stationId.value)?.isDue(NOW)).toBe(
      false,
    );

    await schedules().lineChanged(STATION.lineId);

    expect(memory.schedules.get(STATION.stationId.value)?.checkAfter).toEqual(
      NOW,
    );
  });

  it('forgets the configs rejected against another live config when the line changes', async () => {
    const rejectedAgainst = StationFingerprint.of('c'.repeat(64));
    const rejected = memory.schedules
      .get(STATION.stationId.value)
      ?.configRejected(
        StationFingerprint.of('e'.repeat(64)),
        rejectedAgainst,
        NOW,
      );

    memory.schedules.set(STATION.stationId.value, present(rejected));
    await schedules().lineChanged(STATION.lineId);

    expect(memory.schedules.get(STATION.stationId.value)).toMatchObject({
      rejected: [],
      rejectedAgainst: null,
    });
  });

  it('gives the day back the requests of a search stopped without a verdict, and keeps those of one that ran its course (DOP-12)', async () => {
    const counting = (search: Search, name = 'candidate_asked') => {
      const searchId = search.id;
      const request = CandidateId.of(name);

      memory.schedules.set(
        STATION.stationId.value,
        present(memory.schedules.get(STATION.stationId.value))
          .requested({
            searchId,
            request,
            at: NOW,
            requestsPerDay: 3,
            ofSearch: () => false,
          })
          .stepConfirmed({ kind: 'join', searchId, request }),
      );
    };
    const finishedSearch = aSearch({ requestedBy: 'user_1' }).turnOff(NOW);

    counting(finishedSearch);
    await memory.searchRepository.add(finishedSearch);
    await schedules().searchEnded(ended(finishedSearch, 'stopped'));

    expect(memory.schedules.get(STATION.stationId.value)?.requests).toBeNull();

    const ranItsCourse = aSearch({
      id: 'search_course',
      requestedBy: 'user_1',
    }).recordReplayEndState(
      ReplayId.of('replay_seed'),
      'ceiling-reached',
      { spent: Money.of(1, 'USD'), unpriced: 0 },
      NOW,
      searchRunIds(),
      true,
      true,
    );

    counting(ranItsCourse);
    counting(ranItsCourse, 'candidate_replayed');
    await memory.searchRepository.add(ranItsCourse);
    await schedules().searchEnded(ended(ranItsCourse, 'finished'));

    expect(
      memory.schedules.get(STATION.stationId.value)?.requests?.counted,
    ).toEqual([
      CandidateId.of('candidate_asked'),
      CandidateId.of('candidate_replayed'),
    ]);
  });

  it('looks at a station at once when its alert fires', async () => {
    await schedules().alerted(STATION.stationId);

    expect(memory.schedules.get(STATION.stationId.value)).toMatchObject({
      alertPendingSince: NOW,
      checkAfter: NOW,
    });
  });

  it('drops the schedule with its set', async () => {
    await schedules().setGone(aSet().id);

    expect(memory.schedules.size).toBe(0);
  });

  it('drops every schedule of a deleted team', async () => {
    await schedules().ofTeam(TeamId.of('team_2'));
    expect(memory.schedules.size).toBe(1);

    await schedules().ofTeam(STATION.teamId);
    expect(memory.schedules.size).toBe(0);
  });
});
