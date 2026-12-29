import type { SearchNoticesPort } from '@replays/application/ports/search-notices.port';
import type { StationTheme } from '@replays/application/ports/station-themes.port';
import { JudgeProposals } from '@replays/application/services/judge-proposals.service';
import {
  changeJudgingRequestsFor,
  InMemoryChangeJudgings,
  judgedOnce,
} from '@replays/application/services/judgings.fake-spec';
import {
  calibrationsFor,
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  QUIET,
  STATION_VIEW,
  TRANSACTION,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import type { SearchMonths } from '@replays/application/services/search-months.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import { LineSearchBudget } from '@replays/domain/aggregates/line-search-budget.aggregate';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { HeldJudgeProposalOutdatedError } from '@replays/domain/exceptions/held-judge-proposal-outdated.error';
import { JudgeProposalExistsError } from '@replays/domain/exceptions/judge-proposal-exists.error';
import { JudgeProposalVersionConflictError } from '@replays/domain/exceptions/judge-proposal-version-conflict.error';
import { NoJudgeDraftError } from '@replays/domain/exceptions/no-judge-draft.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import { aLooserJudge, held } from '@replays/domain/judge-proposals.fake-spec';
import {
  aSet,
  BY,
  candidateOf,
  FINGERPRINT,
  LIVE_HASHES,
  NOW,
  replayedAs,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { monthCeilingsOf } from '@replays/domain/services/search-month';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import type { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const SET = aSet(12);

const REFUSING = CalibrationStandard.of({});

const WORKS = 'The change does what the task asks.';

const NOTE = 'The note says how the team will know when it fails.';

const LIVE = candidateOf(
  'live',
  'candidate_live',
  JudgeCriteria.of({ claims: [WORKS, NOTE] }),
);

// qa-tidepool's API station: a maintenance pattern names what people sent back the work the judge passed (R11-P2-93).
const SPEC: StationTheme = {
  id: 'pat_spec',
  key: 'api-spec-not-updated',
  summary:
    'The agent skipped updating the hand-written API spec file (openapi.yaml) for the changed endpoints.',
  surfaced: true,
  corrections: ['task_1', 'task_2', 'task_3'].map((taskId) => ({
    taskId,
    at: NOW,
  })),
};

// A replay of the whole set run twice, by the live config and its judge.
const liveReplay = () => {
  const started = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of('replay_live'),
    set: SET.snapshot,
    candidate: LIVE.asReplayed,
    baseline: true,
    ceiling: Money.ceiling(100, 'USD'),
    at: NOW,
    by: BY,
    repeats: 2,
  });

  started.pullEvents();

  return started;
};

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let pullRequests: InMemoryConfigPullRequests;
let judgings: InMemoryChangeJudgings;
let themes: readonly StationTheme[];

const verdictOf = (met: boolean, reason = 'The note names no signal.') =>
  JudgeVerdict.of({
    reference: true,
    claimResults: [true, met],
    claims: [WORKS, NOTE],
    passThreshold: 1,
    model: 'judge/model',
    reasons: met ? [] : [{ text: reason, steps: [1], hunks: [], claim: 1 }],
    guidance: null,
  });

const proposals = (
  months: Pick<SearchMonths, 'ceilingsOf' | 'locked'> = {
    ceilingsOf: async () => {
      throw new Error('A draft reads no month');
    },
    locked: async () => {
      throw new Error('A draft reads no month');
    },
  },
  judgeOf: SetHealths['judgeOf'] = async () => null,
  waits: JudgeBudgetWait[] = [],
  transaction: TransactionPort = TRANSACTION,
  endAdvice: () => Promise<void> = async () => {},
  advise: SearchNoticesPort['advise'] = async () => {},
) =>
  new JudgeProposals(
    memory.proposalRepository,
    memory.setRepository,
    memory.replayRepository,
    calibrationsFor(memory, suppliers, REFUSING),
    new UncorrectedRuns(suppliers.insights, suppliers.corrections),
    suppliers.configs,
    { at: async () => themes },
    months,
    pullRequests,
    memory.searchRepository,
    judgings,
    suppliers.lines,
    {
      notify: async () => {},
      advise,
      adviseUntilEnded: async () => {},
      endAdvice,
    },
    { sha256: (text: string) => text },
    IDS,
    CLOCK,
    transaction,
    QUIET,
    { judgeOf },
    true,
    memory.ownWorkRepository,
    {
      atStation: async () => null,
      atLine: async () => [],
      record: async (wait) => {
        waits.push(wait);
      },
      clearAtStation: async () => {},
      clearAtLine: async () => {},
      clearOfTeam: async () => {},
    },
    changeJudgingRequestsFor(judgings),
  );

// The judge's verdict on the own work of first runs people sent back: it passes those named.
const ownWorkJudged = async (
  originals: readonly string[],
  passing: readonly string[],
) => {
  for (const each of originals) {
    await memory.ownWorkRepository.add(
      OwnWorkJudgment.requested({
        replayId: ReplayId.of('replay_live'),
        workspaceId: STATION.workspaceId,
        original: RunId.of(each),
        taskId: TaskId.of(each.replace('original_', 'task_')),
        reference: AcceptedReference.of({
          run: RunId.of(`accepted_${each}`),
          stacks: [],
        }),
        checks: null,
        at: NOW,
      }).judged(verdictOf(passing.includes(each))),
    );
  }
};

beforeEach(async () => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  judgings = new InMemoryChangeJudgings(memory.replayRepository);
  memory.judgings = judgings;
  pullRequests = new InMemoryConfigPullRequests();
  themes = [];
  withAcceptedChanges(suppliers.insights, SET);
  suppliers.lines.threshold = ReplayThreshold.of({
    maxRegressions: 0,
    ceiling: 50,
    currency: 'USD',
    minGain: 0.05,
  });
  await memory.setRepository.add(SET);
  await memory.candidateRepository.add(LIVE);
  suppliers.candidates.live = async () => ({
    lineKey: 'delivery',
    fingerprint: FINGERPRINT,
    agentFingerprint: FINGERPRINT,
    scoring: LIVE.scoring,
    hashes: LIVE_HASHES,
  });
});

describe('JudgeProposals drafts what a person can take instead of a judge search (R11-P2-93, R11-P2-97)', () => {
  it('names the sent-back runs the judge passed and the pattern people sent them back for, and drafts its claim', async () => {
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    themes = [SPEC];
    await memory.replayRepository.add(
      replayedAs(liveReplay(), () => 'completed'),
    );
    await ownWorkJudged(sentBack, sentBack.slice(1));

    const drafted = await proposals().stationDraft(SET);

    expect(drafted?.taken).toBeNull();
    expect(drafted?.draft.accepted).toBeNull();
    expect(drafted?.draft.sentBack).toMatchObject({
      theme: { id: 'pat_spec' },
      corrected: 3,
      claim:
        'The change updates the hand-written API spec file (openapi.yaml) for the changed endpoints.',
    });
    expect(
      drafted?.draft.sentBack?.passed.map((each) => each.value).sort(),
    ).toEqual(sentBack.slice(1).sort());
  });

  it('drafts the same claim, taken once, whichever way the accents of the pattern are stored', async () => {
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);
    const spec = (summary: string): readonly StationTheme[] => [
      { ...SPEC, summary },
    ];

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    await memory.replayRepository.add(
      replayedAs(liveReplay(), () => 'completed'),
    );
    await ownWorkJudged(sentBack, sentBack.slice(1));

    themes = spec('The agent skipped updating the cafe\u0301 page.');
    const taken = await proposals().proposeDraft(SET, BY);

    expect(taken.markedClaims).toEqual(['The change updates the café page.']);

    themes = spec('The agent skipped updating the café page.');

    expect(
      (await proposals().stationDraft(SET))?.taken?.id.equals(taken.id),
    ).toBe(true);
  });

  it('rewords the claim the judge fails accepted work on, from its own reasons, with no proof to fund', async () => {
    await memory.replayRepository.add(
      replayedAs(
        liveReplay(),
        () => 'completed',
        1,
        'USD',
        (original) =>
          Number(original.split('_')[1]) < 6
            ? verdictOf(false, 'The task fixes a typo; nothing to monitor.')
            : verdictOf(true),
      ),
    );

    const drafted = await proposals().stationDraft(SET);

    expect(drafted?.draft.sentBack).toBeNull();
    expect(drafted?.draft.accepted).toMatchObject({
      claim: NOTE,
      rewrite:
        'The note says how the team will know when it fails, where the task asks for it.',
      reasons: ['The task fixes a typo; nothing to monitor.'],
    });
    expect(drafted?.draft.accepted?.failed).toHaveLength(6);
  });

  it('opens the draft as a config pull request in the person’s name once, and finds it again', async () => {
    await memory.replayRepository.add(
      replayedAs(
        liveReplay(),
        () => 'completed',
        1,
        'USD',
        (original) =>
          verdictOf(Number(original.split('_')[1]) >= 6, 'No signal named.'),
      ),
    );

    const sent = await proposals().proposeDraft(SET, BY);
    const again = await proposals().proposeDraft(SET, BY);

    expect(sent.isDraft).toBe(true);
    expect(sent.proposedClaims).toEqual([
      WORKS,
      'The note says how the team will know when it fails, where the task asks for it.',
    ]);
    expect(sent.estimate.amount).toBe(0);
    expect(again.id.equals(sent.id)).toBe(true);
    expect(pullRequests.stored.size).toBe(1);
    expect(
      [...pullRequests.stored.values()][0]?.judgeProposalId?.equals(sent.id),
    ).toBe(true);
    expect(
      (await proposals().stationDraft(SET))?.taken?.id.equals(sent.id),
    ).toBe(true);
  });

  it('drafts nothing while replays track live runs', async () => {
    await memory.replayRepository.add(
      replayedAs(
        liveReplay(),
        () => 'completed',
        1,
        'USD',
        () => verdictOf(true),
      ),
    );

    expect(await proposals().stationDraft(SET)).toBeNull();
    await expect(proposals().proposeDraft(SET, BY)).rejects.toThrow(
      NoJudgeDraftError,
    );
  });

  describe('takes of a draft', () => {
    const strictReplay = () =>
      memory.replayRepository.add(
        replayedAs(
          liveReplay(),
          () => 'completed',
          1,
          'USD',
          (original) =>
            verdictOf(Number(original.split('_')[1]) >= 6, 'No signal named.'),
        ),
      );
    const onlyPullRequest = () => present([...pullRequests.stored.values()][0]);
    const store = (pullRequest: ConfigPullRequest) => {
      pullRequests.stored.set(pullRequest.id.value, pullRequest);
    };

    it('lets a person take it again once its pull request failed to open, and says it failed', async () => {
      await strictReplay();

      const first = await proposals().proposeDraft(SET, BY);

      store(
        onlyPullRequest().failed(
          ConfigPullRequestReason.of({
            code: 'file-unwritable',
            message: 'The GitHub App cannot write to acme/platform.',
          }),
          NOW,
        ),
      );

      const failed = await proposals().stationDraft(SET);

      expect(failed?.pullRequest?.current).toBe('failed');
      expect(failed?.proposable).toBe(true);

      const second = await proposals().proposeDraft(SET, BY);

      expect(second.id.equals(first.id)).toBe(false);
      expect(second.evidence).toBe(`${first.evidence}#1`);
      expect((await proposals().stationDraft(SET))?.taken?.id).toEqual(
        second.id,
      );
    });

    it('offers no second take once its pull request closed or merged', async () => {
      await strictReplay();

      const first = await proposals().proposeDraft(SET, BY);

      store(
        onlyPullRequest()
          .open(
            {
              url: PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
              number: 7,
              hostId: 707,
              repository: Repository.of('acme/platform'),
              basedOn: FINGERPRINT,
              proposing: FINGERPRINT,
            },
            NOW,
          )
          .recordHostClose({ merged: false, at: NOW }),
      );

      expect((await proposals().stationDraft(SET))?.proposable).toBe(false);
      expect((await proposals().proposeDraft(SET, BY)).id).toEqual(first.id);
    });

    it('offers no take while another config pull request is open at the station, and refuses one', async () => {
      await strictReplay();
      store(
        ConfigPullRequest.proposeJudge({
          id: ConfigPullRequestId.of('pr_other'),
          proposalId: JudgeProposalId.of('proposal_other'),
          station: SET.station,
          stationKey: 'build',
          lineKey: 'delivery',
          source: STATION_VIEW.source,
          at: NOW,
          by: BY,
        }),
      );

      expect((await proposals().stationDraft(SET))?.proposable).toBe(false);
      await expect(proposals().proposeDraft(SET, BY)).rejects.toThrow(
        PullRequestOpenAtStationError,
      );
    });

    it('finds the first of two takes at the same time, and opens one pull request', async () => {
      await strictReplay();

      const repository = memory.proposalRepository;
      const refused: unknown[] = [];
      const add = repository.add.bind(repository);

      repository.add = async (proposal) => {
        await add(proposal).catch((error: unknown) => {
          refused.push(error);
          throw error;
        });
      };

      const [one, other] = await Promise.all([
        proposals().proposeDraft(SET, BY),
        proposals().proposeDraft(SET, BY),
      ]);

      expect(refused).toEqual([expect.any(JudgeProposalExistsError)]);
      expect(one.id).toEqual(other.id);
      expect(pullRequests.stored.size).toBe(1);
    });

    it('prices a draft in the currency of the replay it rests on, with no search or threshold currency', async () => {
      await strictReplay();
      suppliers.lines.threshold = null;

      expect((await proposals().proposeDraft(SET, BY)).estimate.currency).toBe(
        'USD',
      );
    });
  });
});

describe('JudgeProposals names a judge claim it already tried and declined at the station (R11-P3-17)', () => {
  const FIGURES = figuresOf({
    runs: 8,
    succeeded: 4,
    uncorrectedTasks: 8,
    pairedTasks: 8,
    discordantTasks: 0,
    sentBackRuns: 25,
    sentBackSucceeded: 17,
    sentBackTasks: 13,
  });
  const AFTER = { ...FIGURES, succeeded: 2, success: 2 / 8 };
  const CLAIM =
    'The change updates the hand-written API spec file (openapi.yaml) for the changed endpoints.';

  const declined = (
    id: string,
    at: Date,
    { replay = 'replay_live', fingerprint = FINGERPRINT } = {},
  ) =>
    JudgeProposal.start({
      id: JudgeProposalId.of(id),
      station: STATION,
      stationKey: 'implementation',
      setId: SET.id,
      replayId: ReplayId.of(replay),
      seedCandidateId: LIVE.id,
      fingerprint,
      rubricVersion: LIVE.scoring.rubricVersion,
      evidence: id,
      claims: [WORKS, NOTE],
      passThreshold: 1,
      mustHold: [],
      hardened: [],
      added: [{ claim: CLAIM, themes: [], mustHold: true }],
      removed: [],
      tightened: [],
      kept: [],
      toMark: [],
      estimate: Money.of(3.75, 'USD'),
      before: FIGURES,
      createdAt: NOW,
    }).declinedAs('no-better', { before: FIGURES, after: AFTER }, at);

  // The live config's reading passes sent-back work: off live on that side.
  const offLiveOnSentBack = async () => {
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    await memory.replayRepository.add(
      replayedAs(liveReplay(), () => 'completed'),
    );
    await ownWorkJudged(sentBack, sentBack.slice(1));
  };

  it('finds the newest one on the replay of the current reading', async () => {
    await offLiveOnSentBack();
    await memory.proposalRepository.add(
      declined('proposal_old', new Date(NOW.getTime() - 3_600_000)),
    );
    await memory.proposalRepository.add(declined('proposal_new', NOW));

    expect(await proposals().declinedClaim(SET)).toEqual({
      at: NOW,
      claims: [CLAIM],
      result: {
        kind: 'accepted-worse',
        succeeded: 2,
        runs: 8,
        succeededBefore: 4,
        runsBefore: 8,
      },
    });
  });

  it('names nothing for a decline on an older replay of the same config, which the new reading is fresh evidence against', async () => {
    await offLiveOnSentBack();
    await memory.proposalRepository.add(
      declined('proposal_older_replay', NOW, { replay: 'replay_older' }),
    );

    expect(await proposals().declinedClaim(SET)).toBeNull();
  });

  it('names nothing while replays track live runs, or while Spotlight declined no claim', async () => {
    await memory.proposalRepository.add(declined('proposal_1', NOW));

    expect(await proposals().declinedClaim(SET)).toBeNull();

    memory.proposals.clear();
    await offLiveOnSentBack();

    expect(await proposals().declinedClaim(SET)).toBeNull();
  });
});

describe('JudgeProposals checks the month with nothing else committing to it', () => {
  const POLICY = SearchPolicy.of({
    enabled: true,
    monthlyCeiling: 50,
    currency: 'USD',
    ceiling: 10,
    periodMilliseconds: 1_000,
    onAlert: true,
    cooldownMilliseconds: 1_000,
    agent: null,
    iterations: 1,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

  // The judge disagreed with itself on an older replay, so the 24 runs of the newest are to be judged twice.
  const unstable: SetHealths['judgeOf'] = async () => ({
    replayId: ReplayId.of('replay_older'),
    compared: 24,
    agreed: 12,
    pending: 0,
    agreement: 0.5,
    unstable: true,
    unread: false,
    readAt: NOW,
    newer: { replayId: ReplayId.of('replay_live'), at: NOW },
    earlierConfig: false,
    measuring: false,
  });

  const searchAdmitted = async (amount: number) => {
    const months = memory.months();

    await memory.budgetRepository.opened(
      LineSearchBudget.open({ ...STATION, at: NOW }).admit(
        {
          searchId: SearchId.of('search_meanwhile'),
          ceiling: Money.of(amount, 'USD'),
          pool: 'search',
          admittedAt: NOW,
        },
        STATION.stationId,
        monthCeilingsOf(POLICY, Money.none('USD')),
        await months.spendingOf(STATION.lineId, NOW, 'USD'),
      ),
    );
  };

  const judgedTwice = async () =>
    (
      await memory.replayRepository.find(ReplayId.of('replay_live'))
    )?.entries.filter((each) => each.secondJudging !== null).length;

  beforeEach(async () => {
    suppliers.lines.search = POLICY;
    const replay = replayedAs(liveReplay(), () => 'completed');

    await memory.replayRepository.add(replay);
    for (const { run } of replay.entries) {
      await judgedOnce(judgings, {
        run: present(run),
        workspaceId: STATION.workspaceId,
        teamId: STATION.teamId,
        criteria: LIVE.scoring.judge,
      });
    }
  });

  it('holds what judging the newest reading twice is expected to cost from the moment it is asked for', async () => {
    const committed = async () =>
      (await memory.months().of(STATION.lineId, POLICY, NOW)).tally.search;

    expect(await committed()).toEqual(Money.none('USD'));

    await proposals(memory.months(), unstable).processDue();

    expect(await committed()).toEqual(Money.of(3.6, 'USD'));
  });

  it('judges the newest reading twice when the month holds it', async () => {
    memory.beforeMonthLock = () => searchAdmitted(46);

    const waits: JudgeBudgetWait[] = [];

    await proposals(memory.months(), unstable, waits).processDue();

    expect(await judgedTwice()).toBe(24);
    expect(waits).toEqual([]);
  });

  it('asks only the judge of that reading for its second judgings, also where its first ones are stored without one', async () => {
    await proposals(memory.months(), unstable).processDue();

    const { judgedBy } = present(
      await memory.replayRepository.find(ReplayId.of('replay_live')),
    );
    const again = [...judgings.stored.values()].filter(
      (each) => each.attempt === 2,
    );

    expect(again).toHaveLength(24);
    expect(new Set(again.map((each) => each.judgedBy))).toEqual(
      new Set([judgedBy]),
    );
  });

  it('waits with judging the newest reading twice when a search took the room of the month meanwhile', async () => {
    memory.beforeMonthLock = () => searchAdmitted(47);

    const waits: JudgeBudgetWait[] = [];

    await proposals(memory.months(), unstable, waits).processDue();

    expect(await judgedTwice()).toBe(0);
    expect(waits.map((each) => each.kind)).toEqual(['judged-twice']);
  });
});

describe('JudgeProposals tells the team about the claims its judge keeps', () => {
  it('tells it of other claims than before, and of the same ones as one and the same notice', async () => {
    const abouts: string[] = [];
    const keeping = async (id: string, claims: readonly string[]) => {
      await memory.proposalRepository.add(
        JudgeProposal.start({
          id: JudgeProposalId.of(id),
          station: STATION,
          stationKey: 'implementation',
          setId: SET.id,
          replayId: ReplayId.of('replay_live'),
          seedCandidateId: LIVE.id,
          fingerprint: FINGERPRINT,
          rubricVersion: LIVE.scoring.rubricVersion,
          evidence: id,
          claims: [WORKS, NOTE],
          passThreshold: 1,
          mustHold: [],
          hardened: [],
          added: [],
          removed: [],
          tightened: [],
          kept: claims.map((claim) => ({
            claim,
            failed: 6,
            theme: {
              key: 'spec',
              summary: 'A spec.',
              corrections: 3,
              tasks: 3,
            },
            since: NOW,
            olderRuns: 6,
            runs: 6,
          })),
          toMark: [],
          estimate: Money.none('USD'),
          before: figuresOf({
            runs: 24,
            succeeded: 0,
            uncorrectedTasks: 12,
            pairedTasks: 12,
            discordantTasks: 0,
          }),
          createdAt: NOW,
        }),
      );
      await proposals(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        async ({ about }) => {
          abouts.push(about);
        },
      ).lookedAgain(SET);
    };

    await memory.replayRepository.add(
      replayedAs(liveReplay(), () => 'completed'),
    );
    await keeping('first', [WORKS]);
    await keeping('again', [WORKS]);
    await keeping('both', [NOTE, WORKS]);

    expect(abouts).toHaveLength(3);
    expect(abouts[1]).toBe(abouts[0]);
    expect(abouts[2]).not.toBe(abouts[0]);
  });
});

describe('JudgeProposals holds one looser judge at a station', () => {
  const HOUR = 3_600_000;
  const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
  const stages = () =>
    Object.fromEntries(
      [...memory.proposals.values()].map((each) => [each.id.value, each.stage]),
    );
  let adviceEnded: number;
  const inTransactions = () =>
    proposals(
      undefined,
      undefined,
      undefined,
      memory.proposalTransactions(),
      async () => {
        adviceEnded += 1;
      },
    );
  const looked = () => inTransactions().lookedAgain(SET);
  const threeHeld = async () => {
    for (const [id, hours] of [
      ['oldest', 3],
      ['older', 2],
      ['newest', 1],
    ] as const) {
      await memory.proposalRepository.add(
        held(aLooserJudge(id, hoursAgo(hours), 'replay_before'), NOW),
      );
    }
  };
  const readsSentBackWork = async () => {
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    await ownWorkJudged(sentBack, []);
  };

  // The judge fails every accepted run on the claim the proposals remove.
  beforeEach(async () => {
    adviceEnded = 0;
    await memory.replayRepository.add(
      replayedAs(
        liveReplay(),
        () => 'completed',
        1,
        'USD',
        () => verdictOf(false),
      ),
    );
  });

  it('ends the earlier hold when a newer one is held', async () => {
    await memory.proposalRepository.add(
      held(aLooserJudge('older', hoursAgo(1)), NOW),
    );
    await memory.proposalRepository.add(aLooserJudge('newer', NOW));

    await looked();

    expect(stages()).toEqual({ older: 'released', newer: 'held' });
  });

  it('holds the newer one and ends the earlier one together, or neither: the next look does both', async () => {
    await memory.proposalRepository.add(
      held(aLooserJudge('older', hoursAgo(1)), NOW),
    );
    await memory.proposalRepository.add(aLooserJudge('newer', NOW));

    const { save } = memory.proposalRepository;

    Object.assign(memory.proposalRepository, {
      save: async (each: JudgeProposal) => {
        if (each.id.value === 'older') {
          throw new Error('The process ended');
        }
        await save(each);
      },
    });
    await looked();

    expect(stages()).toEqual({ older: 'held', newer: 'proving' });

    Object.assign(memory.proposalRepository, { save });
    await looked();

    expect(stages()).toEqual({ older: 'released', newer: 'held' });
  });

  it('ends every earlier hold, where a station has more than one from before', async () => {
    await memory.proposalRepository.add(
      held(aLooserJudge('oldest', hoursAgo(2)), NOW),
    );
    await memory.proposalRepository.add(
      held(aLooserJudge('older', hoursAgo(1)), NOW),
    );
    await memory.proposalRepository.add(aLooserJudge('newer', NOW));

    await looked();

    expect(stages()).toEqual({
      oldest: 'released',
      older: 'released',
      newer: 'held',
    });
  });

  it('releases every hold once a later reading reads work people sent back, and then tells the team none is held', async () => {
    await readsSentBackWork();
    await threeHeld();

    await looked();

    expect(stages()).toMatchObject({
      oldest: 'released',
      older: 'released',
      newest: 'released',
    });
    expect(adviceEnded).toBe(1);
  });

  it('keeps telling the team while a hold is left that it could not release, and releases it on the next look', async () => {
    await readsSentBackWork();
    await threeHeld();

    const { save } = memory.proposalRepository;

    Object.assign(memory.proposalRepository, {
      save: async (each: JudgeProposal) => {
        if (each.id.value === 'older') {
          throw new Error('The process ended');
        }
        await save(each);
      },
    });
    await looked();

    expect(stages()).toMatchObject({ newest: 'released', older: 'held' });
    expect(adviceEnded).toBe(0);

    Object.assign(memory.proposalRepository, { save });
    await looked();

    expect(stages()).toMatchObject({ older: 'released', oldest: 'released' });
    expect(adviceEnded).toBe(1);
  });

  it('ends every other hold when a person sends the newest: that one first, then the rest from new to old, then the pull request', async () => {
    await threeHeld();

    const order: string[] = [];
    const { save } = memory.proposalRepository;
    const add = pullRequests.add.bind(pullRequests);

    Object.assign(memory.proposalRepository, {
      save: async (each: JudgeProposal) => {
        order.push(each.id.value);
        await save(each);
      },
    });
    Object.assign(pullRequests, {
      add: async (each: ConfigPullRequest) => {
        order.push('pull request');
        await add(each);
      },
    });
    await inTransactions().sentByAPerson(STATION.stationId, BY);

    expect(stages()).toEqual({
      oldest: 'released',
      older: 'released',
      newest: 'proposed',
    });
    expect(order).toEqual(['newest', 'older', 'oldest', 'pull request']);
    expect(adviceEnded).toBe(1);
  });

  it('keeps every hold when the pull request of the one a person sends cannot be stored', async () => {
    await threeHeld();
    Object.assign(pullRequests, {
      add: async () => {
        throw new PullRequestOpenAtStationError(STATION.stationId);
      },
    });

    await expect(
      inTransactions().sentByAPerson(STATION.stationId, BY),
    ).rejects.toThrow(PullRequestOpenAtStationError);

    expect(stages()).toEqual({ oldest: 'held', older: 'held', newest: 'held' });
    expect(adviceEnded).toBe(0);
  });

  it('keeps telling the team when a newer one is held while a person sends', async () => {
    await threeHeld();

    const add = pullRequests.add.bind(pullRequests);

    Object.assign(pullRequests, {
      add: async (each: ConfigPullRequest) => {
        await add(each);
        await memory.proposalRepository.add(
          held(aLooserJudge('meanwhile', NOW), NOW),
        );
      },
    });
    await inTransactions().sentByAPerson(STATION.stationId, BY);

    expect(stages()).toMatchObject({ newest: 'proposed', meanwhile: 'held' });
    expect(adviceEnded).toBe(0);
  });

  it('refuses to send a hold for a config that is not live any more, keeps it, and sends it once that config is live again', async () => {
    await threeHeld();

    const { live } = suppliers.candidates;

    suppliers.candidates.live = async () => ({
      ...present(await live()),
      fingerprint: StationFingerprint.of('9'.repeat(64)),
    });

    await expect(
      inTransactions().sentByAPerson(STATION.stationId, BY),
    ).rejects.toThrow(HeldJudgeProposalOutdatedError);

    expect(stages()).toEqual({ oldest: 'held', older: 'held', newest: 'held' });
    expect(pullRequests.stored.size).toBe(0);
    expect(adviceEnded).toBe(0);

    suppliers.candidates.live = live;
    await inTransactions().sentByAPerson(STATION.stationId, BY);

    expect(stages()).toMatchObject({ newest: 'proposed' });
  });

  it('declines one that was proved against a config that is not live any more, and keeps the hold it would replace', async () => {
    await memory.proposalRepository.add(
      held(aLooserJudge('older', hoursAgo(1)), NOW),
    );
    await memory.proposalRepository.add(aLooserJudge('newer', NOW));

    const { live } = suppliers.candidates;

    suppliers.candidates.live = async () => ({
      ...present(await live()),
      fingerprint: StationFingerprint.of('9'.repeat(64)),
    });
    await looked();

    expect(stages()).toEqual({ older: 'held', newer: 'declined' });
  });

  it('still holds the newer one when a person sends the earlier one meanwhile', async () => {
    await memory.proposalRepository.add(
      held(aLooserJudge('older', hoursAgo(1)), NOW),
    );
    await memory.proposalRepository.add(aLooserJudge('newer', NOW));

    const { save } = memory.proposalRepository;

    Object.assign(memory.proposalRepository, {
      save: async (each: JudgeProposal) => {
        if (each.id.value === 'older') {
          await save(
            present(memory.proposals.get('older')).sentByAPerson(
              ConfigPullRequestId.of('pr_1'),
              NOW,
            ),
          );
          throw new JudgeProposalVersionConflictError(each.id);
        }
        await save(each);
      },
    });
    await looked();

    expect(stages()).toEqual({ older: 'proposed', newer: 'held' });
  });
});
