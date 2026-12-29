import type { ChangeReviewPort } from '@replays/application/ports/change-review.port';
import type {
  CorrectedRunsDto,
  CorrectedRunsPort,
} from '@replays/application/ports/corrected-runs.port';
import type { InsightsPort } from '@replays/application/ports/insights.port';
import type {
  JudgedRun,
  JudgedRunsPort,
} from '@replays/application/ports/judged-runs.port';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type {
  LinesPort,
  NamedStation,
  SearchedStation,
  StationSettings,
  StationView,
} from '@replays/application/ports/lines.port';
import type { PeoplePort } from '@replays/application/ports/people.port';
import type { PulledChangesPort } from '@replays/application/ports/pulled-changes.port';
import type {
  ReplayedCandidateRow,
  ReplayedCandidatesReaderPort,
  ReplayedPullRequestRow,
} from '@replays/application/ports/replayed-candidates-reader.port';
import type { AgentProblem } from '@replays/application/ports/runs.port';
import type { StartingPointHoldsPort } from '@replays/application/ports/starting-point-holds.port';
import type {
  CandidateValidation,
  LiveStationConfig,
  StationConfigCandidatesPort,
} from '@replays/application/ports/station-config-candidates.port';
import type { StationTheme } from '@replays/application/ports/station-themes.port';
import type {
  PickableRun,
  RunReplayability,
  TrialableRunsPort,
} from '@replays/application/ports/trialable-runs.port';
import { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { CorrectedAtTheirAsk } from '@replays/application/services/corrected-at-their-ask.service';
import { JudgingPrices } from '@replays/application/services/judging-prices.service';
import { LiveCandidates } from '@replays/application/services/live-candidates.service';
import { PendingSearchSteps } from '@replays/application/services/pending-search-steps.service';
import { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type {
  CancelledRun,
  OracleAnswerInput,
  ReplayRunDispatching,
  ReplayRunOrder,
  ReplayRunQueued,
} from '@replays/application/services/replay-run-dispatch.service';
import { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { SearchMonths } from '@replays/application/services/search-months.service';
import type {
  LeasedSearchRun,
  SearchRunDispatching,
  SearchRunOrder,
  SearchRunQueued,
  SearchRunStatus,
  UnclaimedCancellation,
} from '@replays/application/services/search-run-dispatch.service';
import { SetUsage } from '@replays/application/services/set-usage.service';
import { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import { StartSearchReplays } from '@replays/application/services/start-search-replays.service';
import {
  type LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import { LineSearchBudget } from '@replays/domain/aggregates/line-search-budget.aggregate';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import {
  ReplayRunDecision,
  type ReplayRunOwner,
} from '@replays/domain/aggregates/replay-run-decision.aggregate';
import { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import { ConfigPullRequestVersionConflictError } from '@replays/domain/exceptions/config-pull-request-version-conflict.error';
import { JudgeProposalExistsError } from '@replays/domain/exceptions/judge-proposal-exists.error';
import { JudgeProposalVersionConflictError } from '@replays/domain/exceptions/judge-proposal-version-conflict.error';
import { LineSearchBudgetVersionConflictError } from '@replays/domain/exceptions/line-search-budget-version-conflict.error';
import { OwnWorkJudgmentVersionConflictError } from '@replays/domain/exceptions/own-work-judgment-version-conflict.error';
import { ReplayCheckVersionConflictError } from '@replays/domain/exceptions/replay-check-version-conflict.error';
import { ReplayRunDecisionVersionConflictError } from '@replays/domain/exceptions/replay-run-decision-version-conflict.error';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import { StationCalibrationVersionConflictError } from '@replays/domain/exceptions/station-calibration-version-conflict.error';
import { StationSearchScheduleVersionConflictError } from '@replays/domain/exceptions/station-search-schedule-version-conflict.error';
import {
  FINGERPRINT,
  HASHES,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  NOW,
  STATION,
  UNSCORED,
} from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type {
  ConfigPullRequestPlace,
  ConfigPullRequestRepository,
} from '@replays/domain/repositories/config-pull-request.repository';
import type {
  JudgeProposalRepository,
  JudgeProposalSpend,
  JudgeProposalSpendRepository,
} from '@replays/domain/repositories/judge-proposal.repository';
import type { LineSearchBudgetRepository } from '@replays/domain/repositories/line-search-budget.repository';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type {
  ReplayJudgeSpend,
  ReplayJudgeSpendRepository,
} from '@replays/domain/repositories/replay-judge-spend.repository';
import type { ReplayRunDecisionRepository } from '@replays/domain/repositories/replay-run-decision.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type {
  SearchJudgeSpend,
  SearchJudgeSpendRepository,
} from '@replays/domain/repositories/search-judge-spend.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationCalibrationRepository } from '@replays/domain/repositories/station-calibration.repository';
import type { StationSearchScheduleRepository } from '@replays/domain/repositories/station-search-schedule.repository';
import type { LiveRunsOfConfig } from '@replays/domain/services/comparable-sample';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import type {
  JudgedHandover,
  JudgedHunk,
  PinnedHunk,
} from '@replays/domain/services/judge-evidence';
import { isCountedInMonth } from '@replays/domain/services/month-judging';
import { isDueForRefresh } from '@replays/domain/services/replay-set-refresh';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { StackStatus } from '@replays/domain/value-objects/change-checks.vo';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { ChangeStackId } from '@replays/domain/value-objects/change-stack-id.vo';
import type { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { PlannedLine } from '@replays/domain/value-objects/planned-line.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { StationSearchRead } from '@replays/domain/value-objects/station-search-read';
import { changeRoundOf } from '@replays/infrastructure/judging/assist-rounds';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import {
  PersonPrincipal,
  type Principal,
} from '@shared-kernel/domain/value-objects/principal.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const PERSON: Principal = PersonPrincipal.of(UserId.of('user_1'));

export const ACTOR: Actor = actorFor('user_1');

export const STATION_VIEW: StationView = {
  ...STATION,
  lineKey: 'delivery',
  key: 'build',
  name: 'Build',
  source: {
    repository: Repository.of('acme/platform'),
    path: 'teams/core/delivery.tf',
  },
};

export const candidateRowOf = (candidate: Candidate): ReplayedCandidateRow => ({
  id: candidate.id,
  isLive: candidate.isLive,
  isOracle: candidate.isOracle,
  fingerprint: candidate.fingerprint,
  basedOn: candidate.basedOn,
  hypothesis: candidate.search?.hypothesis ?? null,
  hiding: candidate.search?.hiding ?? [],
  changes: candidate.changedFrom.changes,
});

// A search's pull request as the replayed candidates reader lists it.
export const pullRequestRowOf = (
  pullRequest: ConfigPullRequest,
): ReplayedPullRequestRow => {
  const { searchId, candidateId } = pullRequest;

  if (!searchId || !candidateId) {
    throw new Error('Only a search pick is listed with its candidates');
  }

  return {
    id: pullRequest.id,
    searchId,
    candidateId,
    current: pullRequest.current,
    closedBecause: pullRequest.closedBecause,
    closeFailure: pullRequest.closeFailure,
    url: pullRequest.url,
    reason: pullRequest.reason,
  };
};

// As the repository reads them: a pick that waits, one superseded before R11-P1-105, or one made again.
const repickCandidate = (each: StationSearchRead): boolean =>
  each.state === 'finished' &&
  (each.pick?.outcome === 'picked'
    ? each.pick.repicked === true
    : each.pick?.reason === 'pull-request-open' ||
      (each.pick?.reason === 'superseded' &&
        each.pick.decidedAt === undefined));

export class InMemoryReplays {
  readonly sets = new Map<string, ReplaySet>();
  readonly candidates = new Map<string, Candidate>();
  readonly replays = new Map<string, Replay>();
  readonly searches = new Map<string, Search>();
  readonly schedules = new Map<string, StationSearchSchedule>();
  readonly budgets = new Map<string, LineSearchBudget>();
  readonly calibrations = new Map<string, StationCalibration>();
  readonly judgeSpends = new Map<string, SearchJudgeSpend>();
  readonly canaries: Canary[] = [];
  readonly events: DomainEvent[] = [];
  // What the line's task runs cost over the sizing window.
  liveSpend = 0;
  // What people correct the station's work for.
  stationThemes: readonly StationTheme[] = [];
  // The station's live runs on the live config and on others.
  liveRunsOfConfig: LiveRunsOfConfig = {
    onConfig: 0,
    onOtherConfigs: 0,
    latestCosts: [],
    newestAt: null,
  };

  liveRunsAskedOf: StationFingerprint | null = null;

  startsPlannedReplays = false;

  // The sides of a calibration the set's runs read on, for a search seed that calibrates.
  sides: Pick<UncorrectedRuns, 'among'> = {
    among: async () => ({
      firstRuns: new Set(),
      uncorrected: new Set(),
      sentBack: new Set(),
    }),
  };

  private async searchRaised(events: readonly DomainEvent[]): Promise<void> {
    this.events.push(...events);

    for (const each of events) {
      if (this.startsPlannedReplays && each instanceof SearchReplaysPlanned) {
        await new StartSearchReplays(
          this.searchRepository,
          this.replayRepository,
          this.candidateRepository,
          this.setRepository,
          this.sides,
          CLOCK,
          TRANSACTION,
          judgesReading(),
        ).planned(each);
      }
    }
  }

  readerOver(
    pullRequests: InMemoryConfigPullRequests = new InMemoryConfigPullRequests(),
  ): ReplayedCandidatesReaderPort {
    const replays = () => [...this.replays.values()];
    const outcomesWhere = (kept: (replay: Replay) => boolean) =>
      replays()
        .filter(kept)
        .map((each) => each.outcome());
    const searchesWhere = (kept: (search: Search) => boolean) =>
      [...this.searches.values()].filter(kept);

    return {
      startedOfTeamSince: async (teamId, since, max) =>
        replays()
          .filter(
            (each) =>
              each.teamId.equals(teamId) &&
              each.startedAt.getTime() >= since.getTime(),
          )
          .sort(
            (one, other) =>
              other.startedAt.getTime() - one.startedAt.getTime() ||
              (one.id.value < other.id.value ? 1 : -1),
          )
          .slice(0, max),
      sets: async (setIds) =>
        [...this.sets.values()].filter((each) =>
          setIds.some((id) => each.id.equals(id)),
        ),
      searches: async (searchIds) =>
        searchesWhere((each) => searchIds.some((id) => each.id.equals(id))),
      searchesOfSetsStartedSince: async (setIds, since) =>
        searchesWhere(
          (each) =>
            setIds.some((id) => each.setId.equals(id)) &&
            each.startedAt.getTime() >= since.getTime(),
        ),
      outcomesOfSearches: async (searchIds) =>
        outcomesWhere((each) =>
          searchIds.some((id) => each.searchId?.equals(id) ?? false),
        ),
      servingBaselinesOfSets: async (setIds) =>
        outcomesWhere(
          (each) =>
            each.servesAsBaseline && setIds.some((id) => each.setId.equals(id)),
        ),
      healthSamplesOfSets: async (setIds) =>
        outcomesWhere(
          (each) =>
            each.healthSampleGroup !== null &&
            setIds.some((id) => each.setId.equals(id)),
        ),
      outcomes: async (replayIds) =>
        outcomesWhere((each) => replayIds.some((id) => each.id.equals(id))),
      candidates: async (candidateIds) =>
        [...this.candidates.values()]
          .filter((each) => candidateIds.some((id) => each.id.equals(id)))
          .map(candidateRowOf),
      pullRequestsOfSearches: async (searchIds) =>
        [...pullRequests.stored.values()].flatMap((each) => {
          const { searchId, candidateId } = each;

          return searchId &&
            candidateId &&
            searchIds.some((id) => id.value === searchId.value)
            ? [pullRequestRowOf(each)]
            : [];
        }),
    };
  }

  private budgetKey(budget: { lineId: { value: string }; month: Date }) {
    return `${budget.lineId.value}:${budget.month.toISOString()}`;
  }

  readonly judgeSpendRepository: SearchJudgeSpendRepository = {
    record: async (spend) => {
      this.judgeSpends.set(
        `${spend.workspaceId.value}|${spend.purpose}|${spend.key}`,
        spend,
      );
    },
    ofSearches: async (ids) =>
      [...this.judgeSpends.values()].filter((each) =>
        ids.some((id) => id.equals(each.searchId)),
      ),
  };

  readonly proposals = new Map<string, JudgeProposal>();

  readonly proposalSpends = new Map<string, JudgeProposalSpend>();

  private heldProposals(stationId: StationId): readonly JudgeProposal[] {
    return [...this.proposals.values()]
      .filter((each) => each.isHeld && each.station.stationId.equals(stationId))
      .sort(
        (one, other) => other.createdAt.getTime() - one.createdAt.getTime(),
      );
  }

  // Transactions that run one after another; one that fails leaves the judge proposals as they were.
  proposalTransactions(): TransactionPort {
    let last: Promise<unknown> = Promise.resolve();

    return {
      inTransaction: <T>(work: () => Promise<T>): Promise<T> => {
        const run = last.then(async () => {
          const before = [...this.proposals];

          try {
            return await work();
          } catch (error) {
            this.proposals.clear();
            for (const [id, proposal] of before) {
              this.proposals.set(id, proposal);
            }
            throw error;
          }
        });

        last = run.catch(() => undefined);

        return run;
      },
    };
  }

  readonly proposalRepository: JudgeProposalRepository = {
    find: async (id) => this.proposals.get(id.value) ?? null,
    marking: async (run) =>
      [...this.proposals.values()]
        .filter((each) => each.holds(run))
        .sort(
          (one, other) => other.createdAt.getTime() - one.createdAt.getTime(),
        )[0] ?? null,
    provingAt: async (stationId) =>
      [...this.proposals.values()].find(
        (each) => each.isProving && each.station.stationId.equals(stationId),
      ) ?? null,
    heldAt: async (stationId) => this.heldProposals(stationId)[0] ?? null,
    allHeldAt: async (stationId) => this.heldProposals(stationId),
    noBetterOn: async (stationId, replayId) =>
      [...this.proposals.values()]
        .filter(
          (each) =>
            each.declined === 'no-better' &&
            each.replayId.equals(replayId) &&
            each.station.stationId.equals(stationId),
        )
        .sort(
          (one, other) =>
            (other.concludedAt?.getTime() ?? 0) -
            (one.concludedAt?.getTime() ?? 0),
        ),
    madeFrom: async (stationId, evidence) =>
      [...this.proposals.values()].some(
        (each) =>
          each.station.stationId.equals(stationId) &&
          each.evidence === evidence,
      ),
    drafts: async (stationId, evidence) =>
      [...this.proposals.values()]
        .filter(
          (each) =>
            each.isDraft &&
            each.station.stationId.equals(stationId) &&
            (each.evidence === evidence ||
              each.evidence.startsWith(`${evidence}#`)),
        )
        .sort(
          (one, other) => one.createdAt.getTime() - other.createdAt.getTime(),
        ),
    startedAtSince: async (stationId, since) =>
      [...this.proposals.values()].filter(
        (each) =>
          !each.isDraft &&
          each.station.stationId.equals(stationId) &&
          each.createdAt >= since,
      ).length,
    ofLineStartedSince: async (lineId, since) =>
      [...this.proposals.values()].filter(
        (each) => each.station.lineId.equals(lineId) && each.createdAt >= since,
      ),
    add: async (proposal) => {
      if (
        [...this.proposals.values()].some(
          (each) =>
            each.station.stationId.equals(proposal.station.stationId) &&
            each.evidence === proposal.evidence,
        )
      ) {
        throw new JudgeProposalExistsError(proposal.station.stationId);
      }
      this.proposals.set(proposal.id.value, proposal);
    },
    save: async (proposal) => {
      if (this.proposals.get(proposal.id.value)?.version !== proposal.version) {
        throw new JudgeProposalVersionConflictError(proposal.id);
      }
      if (proposal.isDeleted) {
        this.proposals.delete(proposal.id.value);
        return;
      }

      this.proposals.set(
        proposal.id.value,
        JudgeProposal.rehydrate({
          id: proposal.id,
          station: proposal.station,
          stationKey: proposal.stationKey,
          setId: proposal.setId,
          replayId: proposal.replayId,
          seedCandidateId: proposal.seedCandidateId,
          fingerprint: proposal.fingerprint,
          rubricVersion: proposal.rubricVersion,
          origin: proposal.origin,
          evidence: proposal.evidence,
          claims: proposal.claims,
          passThreshold: proposal.passThreshold,
          mustHold: proposal.mustHold,
          added: proposal.added,
          removed: proposal.removed,
          kept: proposal.kept,
          hardened: proposal.hardened,
          tightened: proposal.tightened,
          loosened: proposal.loosened,
          marks: proposal.marks,
          effects: proposal.effects,
          estimate: proposal.estimate,
          stage: proposal.stage,
          before: proposal.before,
          after: proposal.after,
          agreement: proposal.agreement,
          declined: proposal.declined,
          pullRequestId: proposal.pullRequestId,
          createdAt: proposal.createdAt,
          concludedAt: proposal.concludedAt,
          version: proposal.version + 1,
        }),
      );
    },
    ofTeam: async (teamId) =>
      [...this.proposals.values()].filter((each) =>
        each.station.teamId.equals(teamId),
      ),
  };

  readonly proposalSpendRepository: JudgeProposalSpendRepository = {
    record: async (spend) => {
      this.proposalSpends.set(
        `${spend.workspaceId.value}|${spend.purpose}|${spend.key}`,
        spend,
      );
    },
    ofProposals: async (ids) =>
      [...this.proposalSpends.values()].filter((each) =>
        ids.some((id) => id.equals(each.proposalId)),
      ),
  };

  readonly replaySpends = new Map<string, ReplayJudgeSpend>();

  readonly replaySpendRepository: ReplayJudgeSpendRepository = {
    record: async (spend) => {
      const key = `${spend.workspaceId.value}|${spend.purpose}|${spend.key}`;
      const earlier = this.replaySpends.get(key);

      this.replaySpends.set(
        key,
        earlier ? { ...spend, at: earlier.at } : spend,
      );
    },
    ofReplays: async (ids) =>
      [...this.replaySpends.values()].filter((each) =>
        ids.some((id) => id.equals(each.replayId)),
      ),
    ofLineCountedSince: async (lineId, since) =>
      [...this.replaySpends.values()].filter((each) => {
        const replay = this.replays.get(each.replayId.value);
        const round = changeRoundOf({
          workspaceId: each.workspaceId.value,
          purpose: each.purpose,
          key: each.key,
        });

        return (
          each.lineId.equals(lineId) &&
          each.at >= since &&
          replay !== undefined &&
          isCountedInMonth(replay, round?.judging ?? null)
        );
      }),
  };

  // The change judgings the month reads, none until a test sets them.
  judgings: Pick<ChangeJudgingRepository, 'secondJudgingsOut'> = {
    secondJudgingsOut: async () => [],
  };

  months(): SearchMonths {
    return new SearchMonths(
      this.searchRepository,
      this.judgeSpendRepository,
      partial<CanaryRepository>({
        ofLineStartedSince: async (lineId, since) =>
          this.canaries.filter(
            (each) =>
              each.station.lineId.equals(lineId) &&
              each.startedAt.getTime() >= since.getTime(),
          ),
      }),
      {
        of: async (_line, _from, _to, currency) =>
          Money.of(this.liveSpend, currency),
      },
      this.proposalRepository,
      this.proposalSpendRepository,
      this.replaySpendRepository,
      this.budgetRepository,
      {
        secondJudgingsOut: (lineId, askedAfter) =>
          this.judgings.secondJudgingsOut(lineId, askedAfter),
      },
    );
  }

  // What another process commits just before the next lock on the month is granted.
  beforeMonthLock: (() => Promise<void>) | null = null;

  readonly budgetRepository: LineSearchBudgetRepository = {
    opened: async (budget) => {
      const meanwhile = this.beforeMonthLock;

      this.beforeMonthLock = null;
      await meanwhile?.();

      const key = this.budgetKey(budget);
      const found = this.budgets.get(key) ?? budget;

      this.budgets.set(key, found);

      return found;
    },
    locked: async (lineId, month) =>
      this.budgets.get(this.budgetKey({ lineId, month })) ?? null,
    of: async (lineId, month) =>
      this.budgets.get(this.budgetKey({ lineId, month })) ?? null,
    ofTeam: async (teamId) =>
      [...this.budgets.values()].filter((each) => each.teamId.equals(teamId)),
    save: async (budget) => {
      if (
        this.budgets.get(this.budgetKey(budget))?.version !== budget.version
      ) {
        throw new LineSearchBudgetVersionConflictError(budget.lineId);
      }
      if (budget.isDeleted) {
        this.budgets.delete(this.budgetKey(budget));
      } else {
        this.budgets.set(
          this.budgetKey(budget),
          LineSearchBudget.rehydrate({
            lineId: budget.lineId,
            month: budget.month,
            workspaceId: budget.workspaceId,
            teamId: budget.teamId,
            admissions: budget.admissions,
            warned: budget.warned,
            version: budget.version + 1,
          }),
        );
      }
    },
  };

  private calibrationKey(calibration: StationCalibration): string {
    return `${calibration.station.stationId.value}|${calibration.fingerprint.value}|${calibration.rubricVersion}`;
  }

  readonly ownWork = new Map<string, OwnWorkJudgment>();

  readonly ownWorkRepository: OwnWorkJudgmentRepository = {
    ofReplays: async (replayIds) =>
      [...this.ownWork.values()].filter((each) =>
        replayIds.some((id) => id.equals(each.replayId)),
      ),
    pendingOf: async (original) =>
      [...this.ownWork.values()]
        .filter((each) => each.isPending && each.original.equals(original))
        .sort(
          (one, other) =>
            other.requestedAt.getTime() - one.requestedAt.getTime(),
        ),
    ofOriginal: async (original) =>
      [...this.ownWork.values()].filter((each) =>
        each.original.equals(original),
      ),
    newestOf: async (original) =>
      [...this.ownWork.values()]
        .filter((each) => each.original.equals(original))
        .sort(
          (one, other) =>
            other.requestedAt.getTime() - one.requestedAt.getTime(),
        )[0] ?? null,
    add: async (judgment) => {
      const key = `${judgment.replayId.value}|${judgment.original.value}`;

      if (this.ownWork.has(key)) {
        throw new OwnWorkJudgmentVersionConflictError(judgment.original);
      }
      this.ownWork.set(key, judgment);
      this.ownWorkEvents.push(...judgment.pullEvents());
    },
    save: async (judgment) => {
      const key = `${judgment.replayId.value}|${judgment.original.value}`;

      if (this.ownWork.get(key)?.version !== judgment.version) {
        throw new OwnWorkJudgmentVersionConflictError(judgment.original);
      }
      this.ownWorkEvents.push(...judgment.pullEvents());
      if (judgment.isDeleted) {
        this.ownWork.delete(key);
        return;
      }
      this.ownWork.set(
        key,
        OwnWorkJudgment.rehydrate({
          replayId: judgment.replayId,
          workspaceId: judgment.workspaceId,
          original: judgment.original,
          taskId: judgment.taskId,
          reference: judgment.reference,
          checks: judgment.checks,
          judging: judgment.judging,
          requestedAt: judgment.requestedAt,
          version: judgment.version + 1,
        }),
      );
    },
  };

  readonly ownWorkEvents: DomainEvent[] = [];

  readonly calibrationRepository: StationCalibrationRepository = {
    forConfig: async (stationId, fingerprint, rubricVersion) =>
      [...this.calibrations.values()].find(
        (each) =>
          each.station.stationId.equals(stationId) &&
          each.fingerprint.equals(fingerprint) &&
          each.rubricVersion === rubricVersion,
      ) ?? null,
    ofStation: async (stationId) =>
      [...this.calibrations.values()]
        .filter((each) => each.station.stationId.equals(stationId))
        .sort(
          (one, other) => other.measuredAt.getTime() - one.measuredAt.getTime(),
        ),
    ofSet: async (setId) =>
      [...this.calibrations.values()].filter((each) =>
        each.setId.equals(setId),
      ),
    add: async (calibration) => {
      if (this.calibrations.has(this.calibrationKey(calibration))) {
        throw new StationCalibrationVersionConflictError(
          calibration.station.stationId,
        );
      }
      this.calibrations.set(this.calibrationKey(calibration), calibration);
    },
    save: async (calibration) => {
      const key = this.calibrationKey(calibration);

      if (this.calibrations.get(key)?.version !== calibration.version) {
        throw new StationCalibrationVersionConflictError(
          calibration.station.stationId,
        );
      }
      if (calibration.isDeleted) {
        this.calibrations.delete(key);
        return;
      }
      this.calibrations.set(
        key,
        StationCalibration.rehydrate({
          station: calibration.station,
          setId: calibration.setId,
          fingerprint: calibration.fingerprint,
          agentFingerprint: calibration.agentFingerprint,
          rubricVersion: calibration.rubricVersion,
          replayId: calibration.replayId,
          figures: calibration.figures,
          passRule: calibration.passRule,
          measuredAt: calibration.measuredAt,
          version: calibration.version + 1,
        }),
      );
    },
  };

  readonly scheduleRepository: StationSearchScheduleRepository = {
    ofStation: async (stationId) => this.schedules.get(stationId.value) ?? null,
    locked: async (stationId) => this.schedules.get(stationId.value) ?? null,
    ofSet: async (setId) =>
      [...this.schedules.values()].find((each) => each.setId.equals(setId)) ??
      null,
    dueStations: async (now, limit) =>
      [...this.schedules.values()]
        .filter((each) => each.isDue(now))
        .slice(0, limit)
        .map((each) => each.stationId),
    withStepsPendingSince: async (before, limit) =>
      [...this.schedules.values()]
        .filter((each) => {
          const since = each.stepsPendingSince;

          return since !== null && since <= before;
        })
        .slice(0, limit)
        .map((each) => each.stationId),
    ofLine: async (lineId) =>
      [...this.schedules.values()].filter((each) =>
        each.station.lineId.equals(lineId),
      ),
    ofTeam: async (teamId) =>
      [...this.schedules.values()].filter((each) => each.teamId.equals(teamId)),
    add: async (schedule) => {
      this.events.push(...schedule.pullEvents());
      if (!this.schedules.has(schedule.stationId.value)) {
        this.schedules.set(schedule.stationId.value, schedule);
      }
    },
    save: async (schedule) => {
      if (
        this.schedules.get(schedule.stationId.value)?.version !==
        schedule.version
      ) {
        throw new StationSearchScheduleVersionConflictError(schedule.stationId);
      }

      this.events.push(...schedule.pullEvents());
      if (schedule.isDeleted) {
        this.schedules.delete(schedule.stationId.value);
      } else {
        this.schedules.set(
          schedule.stationId.value,
          StationSearchSchedule.rehydrate({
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
            version: schedule.version + 1,
          }),
        );
      }
    },
  };

  readonly setRepository: ReplaySetRepository = {
    find: async (id: ReplaySetId) => this.sets.get(id.value) ?? null,
    ofStation: async (stationId) =>
      [...this.sets.values()].find((each) => each.isAtStation(stationId)) ??
      null,
    atLiveStations: async () =>
      [...this.sets.values()].filter((each) => !each.isAtGoneStation),
    dueForRefresh: async (cutoff) =>
      [...this.sets.values()]
        .filter((each) => isDueForRefresh(each, cutoff))
        .sort(
          (one, other) =>
            (one.refreshedAt?.getTime() ?? -1) -
              (other.refreshedAt?.getTime() ?? -1) ||
            one.id.value.localeCompare(other.id.value),
        ),
    add: async (set) => {
      this.events.push(...set.pullEvents());
      this.sets.set(set.id.value, set);
    },
    locked: async (id: ReplaySetId) => this.sets.get(id.value) ?? null,
    findMany: async (ids) =>
      ids.flatMap((id) => {
        const found = this.sets.get(id.value);
        return found ? [found] : [];
      }),
    ofLine: async (lineId) =>
      [...this.sets.values()].filter((each) =>
        each.station.lineId.equals(lineId),
      ),
    ofTeam: async (teamId) =>
      [...this.sets.values()].filter((each) => each.teamId.equals(teamId)),
    save: async (set) => {
      this.events.push(...set.pullEvents());
      if (set.isDeleted) {
        this.sets.delete(set.id.value);
      } else {
        this.sets.set(set.id.value, savedAgain(set));
      }
    },
  };

  readonly candidateRepository: CandidateRepository = {
    find: async (id: CandidateId) => this.candidates.get(id.value) ?? null,
    findMany: async (ids) =>
      ids.flatMap((id) => {
        const found = this.candidates.get(id.value);
        return found ? [found] : [];
      }),
    add: async (candidate) => {
      this.events.push(...candidate.pullEvents());
      this.candidates.set(candidate.id.value, candidate);
    },
    save: async (candidate) => {
      this.events.push(...candidate.pullEvents());
      if (candidate.isDeleted) {
        this.candidates.delete(candidate.id.value);
      }
    },
    ofTeam: async (teamId) =>
      [...this.candidates.values()].filter((each) =>
        each.teamId.equals(teamId),
      ),
  };

  readonly replayRepository: ReplayRepository = {
    find: async (id: ReplayId) => this.replays.get(id.value) ?? null,
    findMany: async (ids) =>
      ids.flatMap((id) => {
        const found = this.replays.get(id.value);
        return found ? [found] : [];
      }),
    locked: async (id) => this.replays.get(id.value) ?? null,
    lockedMany: async (ids) => this.replayRepository.findMany(ids),
    ranAs: async (run: RunId) =>
      [...this.replays.values()].find((each) => each.ran(run)) ?? null,
    ofSet: async (setId) =>
      [...this.replays.values()].filter((each) => each.setId.equals(setId)),
    liveEndedOfSetAfter: async (setId, at) =>
      [...this.replays.values()].filter(
        (each) =>
          each.setId.equals(setId) &&
          each.liveCandidate &&
          (each.runSubset === null || each.grows !== null) &&
          each.endedAt !== null &&
          each.endedAt > at,
      ),
    healthSamplesOfSets: async (setIds) =>
      [...this.replays.values()].filter(
        (each) =>
          each.healthSampleGroup !== null &&
          setIds.some((id) => each.setId.equals(id)),
      ),
    pairingWith: async (replayId) =>
      [...this.replays.values()]
        .filter(
          (each) =>
            (each.pairwiseReferenceId?.equals(replayId) ?? false) &&
            each.takesPairings,
        )
        .map((each) => each.id),
    ofSearch: async (searchId) =>
      [...this.replays.values()].filter(
        (each) => each.searchId?.equals(searchId) ?? false,
      ),
    teamsDispatching: async () => {
      const teams = new Map<string, TeamId>();
      for (const each of this.replays.values()) {
        if (each.hasWaiting) {
          teams.set(each.teamId.value, each.teamId);
        }
      }
      return [...teams.values()];
    },
    inProgressOfTeam: async (teamId) =>
      [...this.replays.values()].filter(
        (each) => each.teamId.equals(teamId) && each.isInProgress,
      ),
    outsideSearchesInProgressOfOtherTeams: async (workspaceId, teamId) =>
      [...this.replays.values()].filter(
        (each) =>
          each.workspaceId.equals(workspaceId) &&
          !each.teamId.equals(teamId) &&
          !each.searchId &&
          each.isInProgress,
      ),
    dispatchingAtStation: async (stationId) =>
      [...this.replays.values()].filter(
        (each) =>
          each.station.stationId.equals(stationId) && each.isDispatching,
      ),
    newestCalibrationEndedAtStationSince: async (stationId, since) =>
      [...this.replays.values()]
        .filter(
          (each) =>
            each.station.stationId.equals(stationId) &&
            each.calibratedOutsideSearch &&
            each.endedAt !== null &&
            each.endedAt >= since,
        )
        .sort(
          (a, b) => (b.endedAt?.getTime() ?? 0) - (a.endedAt?.getTime() ?? 0),
        )[0] ?? null,
    unconfirmed: async () =>
      [...this.replays.values()].filter((each) => each.unconfirmed.length > 0),
    paused: async () =>
      [...this.replays.values()].filter((each) => each.isPaused),
    pausedAtStation: async (stationId) =>
      [...this.replays.values()].filter(
        (each) => each.isPaused && each.station.stationId.equals(stationId),
      ),
    newestJudgedElsewhere: async (teamId, judgedBy, station, limit) =>
      [...this.replays.values()]
        .filter(
          (each) =>
            each.teamId.equals(teamId) &&
            each.judgedBy === judgedBy &&
            !each.station.stationId.equals(station),
        )
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
        .slice(0, limit),
    add: async (replay) => {
      this.events.push(...replay.pullEvents());
      this.replays.set(replay.id.value, replay);
    },
    save: async (replay) => {
      const existing = this.replays.get(replay.id.value);
      if (existing && existing.version !== replay.version) {
        throw new ReplayVersionConflictError(replay.id.value);
      }
      this.events.push(...replay.pullEvents());
      if (replay.isDeleted) {
        this.replays.delete(replay.id.value);
      } else {
        this.replays.set(replay.id.value, replay);
      }
    },
  };

  // The replays while their runs start: another save comes between a read and its save, unless the read locked the replay.
  whileRunsStart(): ReplayRepository {
    const locked = new Set<string>();
    const locking = (ids: readonly ReplayId[]) => {
      for (const id of ids) {
        locked.add(id.value);
      }
      return this.replayRepository.findMany(ids);
    };

    return {
      ...this.replayRepository,
      locked: async (id) => (await locking([id]))[0] ?? null,
      lockedMany: locking,
      save: async (replay) => {
        if (!locked.has(replay.id.value)) {
          throw new ReplayVersionConflictError(replay.id.value);
        }
        await this.replayRepository.save(replay);
      },
    };
  }

  readonly searchRepository: SearchRepository = {
    find: async (id: SearchId) => this.searches.get(id.value) ?? null,
    locked: async (id: SearchId) => this.searches.get(id.value) ?? null,
    findMany: async (ids) =>
      ids.flatMap((id) => {
        const found = this.searches.get(id.value);
        return found ? [found] : [];
      }),
    ofLineStartedSince: async (lineId, since) =>
      [...this.searches.values()].filter(
        (each) =>
          each.station.lineId.equals(lineId) &&
          each.startedAt.getTime() >= since.getTime(),
      ),
    ranAs: async (run) =>
      [...this.searches.values()].find(
        (each) => each.iterationOf(run) !== null,
      ) ?? null,
    activeAtStation: async (stationId) =>
      [...this.searches.values()].find(
        (each) => each.holdsStation && each.station.stationId.equals(stationId),
      ) ?? null,
    activeOfTeam: async (teamId) =>
      [...this.searches.values()].filter(
        (each) => each.holdsStation && each.station.teamId.equals(teamId),
      ),
    runningReplays: async (scope) =>
      [...this.searches.values()].filter((each) => {
        if (!each.runsReplays) {
          return false;
        }
        if ('teamId' in scope) {
          return each.teamId.equals(scope.teamId);
        }
        if ('lineId' in scope) {
          return each.station.lineId.equals(scope.lineId);
        }

        return 'stationId' in scope
          ? each.station.stationId.equals(scope.stationId)
          : each.setId.equals(scope.setId);
      }),
    awaitingReplaysOfTeam: async (teamId) =>
      [...this.searches.values()].filter(
        (each) =>
          each.unendedReplays.length > 0 && each.station.teamId.equals(teamId),
      ),
    newestAtStation: async (stationId) =>
      [...this.searches.values()]
        .filter((each) => each.station.stationId.equals(stationId))
        .sort(
          (one, other) =>
            other.startedAt.getTime() - one.startedAt.getTime() ||
            other.id.value.localeCompare(one.id.value),
        )[0] ?? null,
    activeOfSet: async (setId) =>
      [...this.searches.values()].find(
        (each) => each.holdsStation && each.setId.equals(setId),
      ) ?? null,
    ofStation: async (stationId) =>
      [...this.searches.values()].filter((each) =>
        each.station.stationId.equals(stationId),
      ),
    ofTeam: async (teamId) =>
      [...this.searches.values()].filter((each) => each.teamId.equals(teamId)),
    waiting: async () =>
      [...this.searches.values()].filter((each) => each.waitsForGateTasks),
    unprovenDeclines: async () =>
      [...this.searches.values()].filter(
        (each) =>
          each.gate === null &&
          each.pick?.outcome === 'declined' &&
          each.pick.reason === 'pattern-not-proven',
      ),
    repickCandidates: async () =>
      [...this.searches.values()]
        .map((each) => each.stationSearchRead)
        .filter(repickCandidate),
    repickCandidatesAt: async (stationId) =>
      [...this.searches.values()]
        .map((each) => each.stationSearchRead)
        .filter(
          (each) => repickCandidate(each) && each.stationId.equals(stationId),
        ),
    picksAtStation: async (stationId) =>
      [...this.searches.values()]
        .filter((each) => each.station.stationId.equals(stationId))
        .map((each) => each.stationSearchRead),
    advancing: async (endedAfter) =>
      [...this.searches.values()].filter(
        (each) =>
          each.holdsStation ||
          each.awaitingAgentSpend.length > 0 ||
          each.unendedReplays.length > 0 ||
          (each.runToCancel !== null &&
            each.endedAt !== null &&
            each.endedAt.getTime() > endedAfter.getTime()) ||
          ([...this.replays.values()].some(
            (replay) =>
              replay.searchId?.equals(each.id) === true &&
              replay.entries.some((entry) => entry.holdsARunner),
          ) &&
            Math.max(
              each.endedAt?.getTime() ?? 0,
              each.pick?.decidedAt?.getTime() ?? 0,
            ) > endedAfter.getTime()),
      ),
    add: async (search) => {
      const raised = search.pullEvents();

      this.searches.set(search.id.value, search);
      await this.searchRaised(raised);
    },
    save: async (search) => {
      const raised = search.pullEvents();

      if (search.isDeleted) {
        this.searches.delete(search.id.value);
      } else {
        this.searches.set(search.id.value, search);
      }
      await this.searchRaised(raised);
    },
  };
}

export class FakeLines implements LinesPort {
  threshold: ReplayThreshold | null = null;
  search: SearchPolicy | null = null;

  station = async (
    lineId: LineId,
    stationId: StationId,
  ): Promise<StationView | null> =>
    lineId.equals(STATION_VIEW.lineId) &&
    stationId.equals(STATION_VIEW.stationId)
      ? STATION_VIEW
      : null;

  findStation = async (stationId: StationId): Promise<StationView | null> =>
    stationId.equals(STATION_VIEW.stationId) ? STATION_VIEW : null;

  keyed = async (lineId: LineId, key: string): Promise<StationView | null> =>
    lineId.equals(STATION_VIEW.lineId) && key === STATION_VIEW.key
      ? STATION_VIEW
      : null;

  namedStation = async (
    lineId: LineId,
    stationId: StationId,
  ): Promise<NamedStation | null> => {
    const station = await this.station(lineId, stationId);

    return station
      ? {
          lineKey: station.lineKey,
          lineName: 'Delivery',
          key: station.key,
          name: station.name,
          source: station.source,
        }
      : null;
  };

  searchedStation = async (
    lineId: LineId,
    stationId: StationId,
  ): Promise<SearchedStation | null> => {
    const station = await this.station(lineId, stationId);

    return station
      ? {
          workspaceId: station.workspaceId,
          teamId: station.teamId,
          runsAnAgent: true,
          placement: RunnerPlacement.anywhere(),
        }
      : null;
  };

  stationSettings = async (): Promise<StationSettings | null> => ({
    block: StationBlock.of({ key: 'build', name: 'Build', kind: 'work' }),
    threshold: this.threshold,
    search: this.search,
    agent: null,
  });

  candidateBlock = async (
    _line: LineId,
    _station: StationId,
    block: unknown,
    _planned: PlannedLine | null,
  ): Promise<StationBlock | null> => StationBlock.of(block);
}

export class FakeStationConfigCandidates implements StationConfigCandidatesPort {
  live = async (): Promise<LiveStationConfig | null> => ({
    lineKey: 'delivery',
    fingerprint: FINGERPRINT,
    agentFingerprint: FINGERPRINT,
    scoring: UNSCORED,
    hashes: LIVE_HASHES,
  });

  validate = async (): Promise<CandidateValidation | null> => ({
    ok: true,
    fingerprint: FINGERPRINT,
    hashes: HASHES,
    liveHashes: LIVE_HASHES,
    scoring: UNSCORED,
    changedFrom: StationChanges.none(LIVE_FINGERPRINT),
    dependsOn: { harnessProfile: null, skills: [], tools: [] },
    liveDependsOn: { harnessProfile: null, skills: [], tools: [] },
  });
}

// As the database reads it back: each save raises the version.
const savedAgain = (set: ReplaySet): ReplaySet =>
  ReplaySet.rehydrate({
    id: set.id,
    station: set.station,
    entries: set.entries,
    createdAt: set.createdAt,
    refreshedAt: set.refreshedAt,
    lastRefresh: set.lastRefresh,
    failedRefreshes: set.failedRefreshes,
    stationGoneAt: set.stationGoneAt,
    dropped: set.dropped,
    version: set.version + 1,
  });

class FakeTrialableRuns implements TrialableRunsPort {
  readonly replayables = new Map<string, RunReplayability>();

  recent: PickableRun[] = [];

  replayable = async (_workspace: unknown, runs: readonly RunId[]) =>
    runs.flatMap((run) => {
      const found = this.replayables.get(run.value);
      return found ? [found] : [];
    });

  runSummaries = async (workspace: unknown, runs: readonly RunId[]) =>
    (await this.replayable(workspace, runs)).map((each) => ({
      ...each,
      title: null as string | null,
      endedAt: null,
    }));

  recentAt = async () => this.recent;
}

class FakeStartingPointHolds implements StartingPointHoldsPort {
  readonly held = new Map<string, readonly string[]>();

  hold = async (
    holder: string,
    _workspace: unknown,
    runs: readonly RunId[],
  ) => {
    this.held.set(
      holder,
      runs.map((each) => each.value),
    );
  };

  release = async (holder: string) => {
    this.held.delete(holder);
  };
}

class FakeRunDispatch implements ReplayRunDispatching, SearchRunDispatching {
  readonly dispatched: ReplayRunOrder[] = [];
  readonly cancelledQueued: string[] = [];
  unqueued: ReplayRunQueued | null = null;

  cancelled: { run: string; leaveRunAsIs: boolean }[] = [];

  queuedRuns = new Set<string>();

  cancel = async (
    run: RunId,
    _owner: ReplayRunOwner,
    leaveRunAsIs: boolean,
  ): Promise<CancelledRun> => {
    this.cancelled.push({ run: run.value, leaveRunAsIs });
    return this.queuedRuns.has(run.value)
      ? { wasQueued: true, fingerprint: FINGERPRINT }
      : { wasQueued: false };
  };

  unanswerable = new Set<string>();

  answerable = async (
    inputs: readonly OracleAnswerInput[],
  ): Promise<readonly RunId[]> =>
    inputs
      .filter((each) => !this.unanswerable.has(each.run.value))
      .map((each) => each.run);

  dispatch = async (order: ReplayRunOrder): Promise<ReplayRunQueued> => {
    this.dispatched.push(order);
    return this.unqueued ?? { queued: true, fingerprint: FINGERPRINT };
  };

  cancelQueued = async (runs: readonly RunId[]) => {
    this.cancelledQueued.push(...runs.map((each) => each.value));
  };

  invalidAgent: AgentProblem | null = null;

  agentProblem = () => this.invalidAgent;

  readonly searchesDispatched: SearchRunOrder[] = [];

  searchRefused = false;

  dispatchSearch = async (order: SearchRunOrder): Promise<SearchRunQueued> => {
    this.searchesDispatched.push(order);
    return { queued: !this.searchRefused };
  };

  readonly cancelledSearchRuns: string[] = [];

  cancelSearchRun = async (run: RunId) => {
    this.cancelledSearchRuns.push(run.value);
  };

  readonly leasedSearchRuns = new Map<string, LeasedSearchRun>();

  leasedSearchRun = async (run: RunId) =>
    this.leasedSearchRuns.get(run.value) ?? null;

  unclaimed: UnclaimedCancellation = { outcome: 'cancelled', started: false };

  readonly cancelledUnclaimed: string[] = [];

  cancelUnclaimedSearchRun = async (
    run: RunId,
  ): Promise<UnclaimedCancellation> => {
    if (this.unclaimed.outcome === 'cancelled') {
      this.cancelledUnclaimed.push(run.value);
    }
    return this.unclaimed;
  };

  readonly runStatuses = new Map<string, SearchRunStatus>();

  searchRunStatuses = async (runs: readonly RunId[]) =>
    runs.flatMap((run) => {
      const status = this.runStatuses.get(run.value);
      return status ? [status] : [];
    });
}

export const liveFrom = (configs: StationConfigs) => {
  const live = configs.live.bind(configs);

  return async (): Promise<LiveConfig> => {
    const read = await live(STATION.lineId, STATION.stationId);

    if (!read) {
      throw new Error('The fake station has no live config');
    }

    return read;
  };
};

// Every replayed run is the one people accepted; a test marks the ones a person corrected.
class FakeCorrectedRuns implements CorrectedRunsPort {
  readonly corrected = new Set<string>();

  readonly replies = new Map<string, readonly number[]>();

  readonly awaiting = new Set<string>();

  readonly conflictOnly = new Set<string>();

  // Runs a person sent back for their own change.
  readonly sentBackByPerson = new Set<string>();

  async correctedAmong(runs: readonly RunId[]): Promise<CorrectedRunsDto> {
    const values = runs.map((each) => each.value);

    return {
      faulted: new Set(
        values.filter(
          (each) => this.corrected.has(each) || this.replies.has(each),
        ),
      ),
      awaiting: new Set(values.filter((each) => this.awaiting.has(each))),
      conflictOnly: new Set(
        values.filter((each) => this.conflictOnly.has(each)),
      ),
      conflictAfterDone: new Set(),
      sentBackByPerson: new Set(
        values.filter((each) => this.sentBackByPerson.has(each)),
      ),
    };
  }

  async correctingRepliesAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>> {
    return new Map(
      runs.flatMap((each) => {
        const replies = this.replies.get(each.value);

        return replies ? [[each.value, replies] as const] : [];
      }),
    );
  }
}

// Insights' station-success rule fails a run a correction faults, as maintenance reads it.
const faultedAmong = async (
  corrections: Pick<CorrectedRunsPort, 'correctedAmong'> | null,
  runs: readonly RunId[],
): Promise<ReadonlySet<string>> =>
  corrections ? (await corrections.correctedAmong(runs)).faulted : new Set();

const acceptedAsReplayed = (
  laterRuns: ReadonlyMap<string, number>,
  corrections: Pick<CorrectedRunsPort, 'correctedAmong'>,
): InsightsPort => ({
  acceptedChangesOf: async (runs) =>
    new Map(runs.map((each) => [each.value, each] as const)),
  originalOutcomes: async () => new Map(),
  cameBackOf: (runs) => faultedAmong(corrections, runs),
  runNumbersOf: async (runs) =>
    new Map(
      runs.map((each) => [each.value, laterRuns.get(each.value) ?? 1] as const),
    ),
  laterRunsOf: async () => new Map(),
});

export class FakeSuppliers {
  readonly corrections = new FakeCorrectedRuns();
  readonly lines = new FakeLines();
  readonly candidates = new FakeStationConfigCandidates();
  readonly configs = new StationConfigs(this.candidates, this.lines);
  readonly insights = new FakeInsights(this.corrections);
  readonly trialableRuns = new FakeTrialableRuns();
  readonly holds = new FakeStartingPointHolds();
  readonly dispatch = new FakeRunDispatch();
}

export const peopleWho = (mayPlan: boolean | null): PeoplePort => ({
  membershipOn: async () =>
    mayPlan === null ? null : { workspaceId: STATION.workspaceId, mayPlan },
  teamKey: async () => 'core',
});

export const accessFor = (
  memory: InMemoryReplays,
  suppliers: FakeSuppliers,
  mayPlan: boolean | null = true,
): ReplaysAccess =>
  new ReplaysAccess(
    peopleWho(mayPlan),
    suppliers.lines,
    memory.setRepository,
    memory.replayRepository,
    memory.searchRepository,
  );

export class FakeChangeReview implements ChangeReviewPort {
  readonly stacks = new Map<string, StackStatus[]>();
  readonly rechecks = new Map<string, StackStatus[]>();
  readonly recheckRequests: string[] = [];
  readonly wanted: string[] = [];
  recheckableStacks: readonly string[] = ['stack_1'];

  async stacksOf(run: RunId): Promise<readonly StackStatus[]> {
    return this.stacks.get(run.value) ?? [];
  }

  async wantStacksOf(run: RunId): Promise<void> {
    this.wanted.push(run.value);
  }

  async rechecksOf(run: RunId): Promise<readonly StackStatus[]> {
    return this.rechecks.get(run.value) ?? [];
  }

  async recheckable(): Promise<readonly ChangeStackId[]> {
    return this.recheckableStacks.map((each) => ChangeStackId.of(each));
  }

  async recheck(run: RunId, stackId: ChangeStackId): Promise<void> {
    this.recheckRequests.push(`${run.value}#${stackId.value}`);
  }
}

export class FakeInsights implements InsightsPort {
  readonly accepted = new Set<string>();
  readonly sentBack = new Set<string>();
  // Runs whose send-back had a cause outside the run, as the team's retraction.
  readonly excused = new Set<string>();
  readonly acceptedLater = new Map<string, string>();
  // Runs that came after an earlier run of their task at the station; all others are first runs.
  readonly laterRuns = new Map<string, number>();
  // Each run's later runs of its task at its station.
  readonly runsAfter = new Map<string, readonly string[]>();

  constructor(
    private readonly corrections: Pick<
      CorrectedRunsPort,
      'correctedAmong'
    > | null = null,
  ) {}

  async acceptedChangesOf(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, RunId>> {
    return new Map(
      runs.flatMap((run) => {
        const change = this.accepted.has(run.value)
          ? run.value
          : this.acceptedLater.get(run.value);

        return nonEmpty(change) ? [[run.value, RunId.of(change)] as const] : [];
      }),
    );
  }

  async originalOutcomes(): Promise<ReadonlyMap<string, OriginalOutcome>> {
    return new Map([
      ...[...this.accepted].map((run) => [run, 'accepted'] as const),
      ...[...this.sentBack].map((run) => [run, 'sent-back'] as const),
    ]);
  }

  // Insights' station-success rule: a person's send-back brings the work back unless it had an outside cause, and a correction that faults the run's work fails it.
  async cameBackOf(runs: readonly RunId[]): Promise<ReadonlySet<string>> {
    const faulted = await faultedAmong(this.corrections, runs);

    return new Set(
      runs
        .map((run) => run.value)
        .filter(
          (run) =>
            (this.sentBack.has(run) && !this.excused.has(run)) ||
            faulted.has(run),
        ),
    );
  }

  async runNumbersOf(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, number>> {
    return new Map(
      runs.map(
        (run) => [run.value, this.laterRuns.get(run.value) ?? 1] as const,
      ),
    );
  }

  async laterRunsOf(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    return new Map(
      runs.map((run) => [run.value, this.runsAfter.get(run.value) ?? []]),
    );
  }
}

export const withAcceptedChanges = (
  insights: FakeInsights,
  set: ReplaySet,
): ReplaySet => {
  for (const run of set.runs) {
    insights.acceptedLater.set(run.value, `accepted_${run.value}`);
  }

  return set;
};

export const QUIET: LoggerPort = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export const CLOCK: ClockPort = { now: () => NOW, sleep: async () => {} };

// Scores the runs it was told showed the pattern as shown, the rest as clear, and none it was told left nothing to read.
export const signalsShowing = (
  shown: ReadonlySet<string> = new Set(),
  unread: ReadonlySet<string> = new Set(),
): SignalledReplays =>
  new SignalledReplays(
    {
      scored: async (request) =>
        new Map(
          request.runs.map((each) => [
            each.runId,
            unread.has(each.runId)
              ? 'unread'
              : shown.has(each.runId)
                ? 'shown'
                : 'clear',
          ]),
        ),
    },
    QUIET,
  );

let id = 0;

export const IDS = {
  generate: (): string => {
    id += 1;
    return `id_${id}`;
  },
};

export const TRANSACTION = {
  inTransaction: <T>(work: () => Promise<T>): Promise<T> => work(),
};

export const usageFor = (
  memory: InMemoryReplays,
  checks: ReplayCheckRepository = new InMemoryChecks(memory.events),
): SetUsage =>
  new SetUsage(
    { ...memory.searchRepository },
    { ...memory.replayRepository },
    checks,
  );

export class FakePulledChanges implements PulledChangesPort {
  readonly pushed = new Map<string, readonly string[]>();
  /** Stacks the run made itself, that no person pushed. */
  readonly own = new Set<string>();

  async referenceStacks(run: RunId): Promise<readonly string[]> {
    return this.pushed.get(run.value) ?? [];
  }

  async changeOf(stacks: readonly string[]): Promise<readonly PinnedHunk[]> {
    return stacks.map((each) => ({
      ...hunkOf(each),
      repository: null,
      pushed: !this.own.has(each),
    }));
  }
}

const hunkOf = (id: string): JudgedHunk => ({
  id,
  path: `${id}.ts`,
  header: '@@ -1 +1 @@',
  lines: ['-before', '+after'],
});

export class FakeJudgedRuns implements JudgedRunsPort {
  readonly unchanged = new Set<string>();
  readonly handovers = new Map<string, JudgedHandover>();
  // Runs that left every checkout on the commit they began on.
  readonly uncommitted = new Set<string>();

  async of(run: RunId): Promise<JudgedRun> {
    return {
      title: run.value,
      description: null,
      steps: [],
      hunks: this.unchanged.has(run.value) ? [] : [hunkOf(run.value)],
      taskBranch: null,
      baseBranch: null,
      blockedTools: [],
      replayed: true,
      handover: this.handovers.get(run.value) ?? null,
      ownChange: this.uncommitted.has(run.value) ? false : null,
      stationRound: null,
    };
  }
}

export const acceptedChangesFor = (
  insights: InsightsPort,
  pulled: PulledChangesPort = new FakePulledChanges(),
  judged: JudgedRunsPort = new FakeJudgedRuns(),
  clock: ClockPort = CLOCK,
): AcceptedChanges => new AcceptedChanges(judged, pulled, insights, clock);

export const refreshingFor = (
  memory: InMemoryReplays,
  suppliers: FakeSuppliers,
  insights: InsightsPort = suppliers.insights,
  pulled: PulledChangesPort = new FakePulledChanges(),
  judged: JudgedRunsPort = new FakeJudgedRuns(),
  clock: ClockPort = CLOCK,
): RefreshReplaySets =>
  new RefreshReplaySets(
    memory.setRepository,
    memory.searchRepository,
    usageFor(memory),
    suppliers.trialableRuns,
    insights,
    acceptedChangesFor(insights, pulled, judged, clock),
    new UncorrectedRuns(insights, suppliers.corrections),
    new CorrectedAtTheirAsk(suppliers.trialableRuns, suppliers.corrections),
    clock,
    TRANSACTION,
    QUIET,
  );

// The run people accepted changes late: the judge asks where its task goes from now on.
export const handsOver = (judged: FakeJudgedRuns, run: string): void => {
  judged.unchanged.add(run);
  judged.handovers.set(run, {
    note: 'Ready for review.',
    to: { kind: 'onward' },
  });
};

// Refreshing that remembers what a refused ask for a search read, before the run people accepted for this one changed.
export const refreshingAfterRefusedAsk = async (
  memory: InMemoryReplays,
  suppliers: FakeSuppliers,
  changed: string,
): Promise<RefreshReplaySets> => {
  const judged = new FakeJudgedRuns();
  const refreshing = refreshingFor(
    memory,
    suppliers,
    suppliers.insights,
    new FakePulledChanges(),
    judged,
  );

  for (const set of memory.sets.values()) {
    withAcceptedChanges(suppliers.insights, set);
    await refreshing.asRefreshed(set.id, [], null, 'recent');
  }
  handsOver(judged, `accepted_${changed}`);

  return refreshing;
};

export const snapshotsFor = (
  memory: InMemoryReplays,
  suppliers: FakeSuppliers,
  mayPlan: boolean | null = true,
): LiveCandidates =>
  new LiveCandidates(
    peopleWho(mayPlan),
    suppliers.configs,
    memory.candidateRepository,
    IDS,
    CLOCK,
    TRANSACTION,
    QUIET,
  );

export const calibrationsFor = (
  memory: InMemoryReplays,
  suppliers: FakeSuppliers,
  standard: CalibrationStandard = CalibrationStandard.of({ refuses: false }),
  // The set as a test keeps it, unless the test passes a refresh.
  refreshing: Pick<RefreshReplaySets, 'refreshBefore'> = {
    refreshBefore: async () => false,
  },
  judges: JudgesPort = judgesReading(),
): ReplayCalibrations =>
  new ReplayCalibrations(
    memory.calibrationRepository,
    memory.replayRepository,
    memory.candidateRepository,
    memory.searchRepository,
    memory.setRepository,
    suppliers.configs,
    snapshotsFor(memory, suppliers),
    {
      of: async (_station, config) => {
        memory.liveRunsAskedOf = config.agentFingerprint;
        return memory.liveRunsOfConfig;
      },
    },
    new UncorrectedRuns(
      acceptedAsReplayed(suppliers.insights.laterRuns, suppliers.corrections),
      suppliers.corrections,
    ),
    refreshing,
    judgingPricesFor(memory),
    standard,
    IDS,
    CLOCK,
    TRANSACTION,
    memory.ownWorkRepository,
    { at: async () => memory.stationThemes },
    judges,
    memory.months(),
    memory.replaySpendRepository,
  );

// Reads a judging session keyed `change-judging:<run>:…`, as the change judge publishes them, back to its run.
const judgingPricesFor = (memory: InMemoryReplays): JudgingPrices =>
  new JudgingPrices(memory.judgeSpendRepository, memory.replaySpendRepository, {
    roundOf: (session) => {
      const [kind, run] = session.key.split(':');

      return kind === 'change-judging' && run
        ? ChangeJudgingRound.of({
            runId: RunId.of(run),
            judging: 1,
            attempt: 1,
          })
        : null;
    },
  });

export const stepsFor = (
  memory: InMemoryReplays,
  suppliers: FakeSuppliers,
  clock: ClockPort = CLOCK,
): PendingSearchSteps =>
  new PendingSearchSteps(
    memory.scheduleRepository,
    memory.searchRepository,
    memory.budgetRepository,
    snapshotsFor(memory, suppliers),
    clock,
    TRANSACTION,
    QUIET,
  );

export class InMemoryConfigPullRequests implements ConfigPullRequestRepository {
  readonly stored = new Map<string, ConfigPullRequest>();
  readonly events: DomainEvent[] = [];

  async find(id: { value: string }): Promise<ConfigPullRequest | null> {
    return this.stored.get(id.value) ?? null;
  }

  async forCandidate(
    searchId: { value: string },
    candidateId: { value: string },
  ): Promise<ConfigPullRequest | null> {
    return (
      [...this.stored.values()].find(
        (each) =>
          each.searchId?.value === searchId.value &&
          each.candidateId?.value === candidateId.value,
      ) ?? null
    );
  }

  async revertOf(id: { value: string }): Promise<ConfigPullRequest | null> {
    return (
      [...this.stored.values()].find(
        (each) => each.reverts?.value === id.value,
      ) ?? null
    );
  }

  async revertsAt(stationId: StationId): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.station.stationId.equals(stationId) && each.reverts !== null,
    );
  }

  async ofSearch(searchId: { value: string }): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) => each.searchId?.value === searchId.value,
    );
  }

  async findMany(
    ids: readonly { value: string }[],
  ): Promise<ConfigPullRequest[]> {
    return ids.flatMap((id) => {
      const found = this.stored.get(id.value);
      return found ? [found] : [];
    });
  }

  async ofTeam(teamId: { value: string }): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) => each.teamId.value === teamId.value,
    );
  }

  async openAtStation(stationId: StationId): Promise<boolean> {
    return [...this.stored.values()].some(
      (each) => each.station.stationId.equals(stationId) && each.isOpen,
    );
  }

  async openOfStation(stationId: StationId): Promise<ConfigPullRequest | null> {
    return (
      [...this.stored.values()].find(
        (each) => each.station.stationId.equals(stationId) && each.isOpen,
      ) ?? null
    );
  }

  async raisesAt(stationId: StationId): Promise<readonly ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.station.stationId.equals(stationId) && each.ceilingRaise !== null,
    );
  }

  async openRaisesAt(
    stationId: StationId,
  ): Promise<readonly ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.station.stationId.equals(stationId) &&
        each.isOpen &&
        each.ceilingRaise !== null,
    );
  }

  async openRaisesOnLine(
    lineId: LineId,
  ): Promise<readonly ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.station.lineId.equals(lineId) &&
        each.isOpen &&
        each.ceilingRaise !== null,
    );
  }

  async fromHost(
    workspaceId: { value: string },
    key: { hostId: number | null; repository: string; number: number },
  ): Promise<ConfigPullRequest | null> {
    return (
      [...this.stored.values()].find(
        (each) =>
          each.workspaceId.value === workspaceId.value &&
          (key.hostId === null
            ? each.repository?.value.toLowerCase() ===
                key.repository.toLowerCase() && each.number === key.number
            : each.hostId === key.hostId),
      ) ?? null
    );
  }

  async dueForCheck(
    checkedBefore: Date,
    limit: number,
    except: readonly ConfigPullRequestId[],
  ): Promise<readonly ConfigPullRequestPlace[]> {
    return [...this.stored.values()]
      .filter(
        (each) =>
          each.current === 'opened' &&
          each.checkedAt !== null &&
          each.checkedAt < checkedBefore &&
          !except.some((one) => one.equals(each.id)),
      )
      .slice(0, limit);
  }

  async openedOnLine(lineId: LineId): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) => each.station.lineId.equals(lineId) && each.current === 'opened',
    );
  }

  async madeFilesAt(
    stationId: StationId,
    repository: Repository,
  ): Promise<readonly string[]> {
    return [...this.stored.values()].flatMap((each) =>
      each.station.stationId.equals(stationId) &&
      each.current === 'merged' &&
      each.repository?.value.toLowerCase() === repository.value.toLowerCase()
        ? each.madeFiles
        : [],
    );
  }

  async mergedAt(stationId: StationId): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.station.stationId.equals(stationId) &&
        each.current === 'merged' &&
        each.revert === null,
    );
  }

  async mergedOnLine(
    lineId: LineId,
    since: Date,
  ): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.station.lineId.equals(lineId) &&
        each.current === 'merged' &&
        each.revert === null &&
        (each.mergedAt?.getTime() ?? 0) >= since.getTime(),
    );
  }

  async mergedNotTaken(since: Date): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.current === 'merged' &&
        each.appliedAt === null &&
        each.revert === null &&
        (each.mergedAt?.getTime() ?? 0) >= since.getTime(),
    );
  }

  async blockedOnLine(lineId: LineId): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.station.lineId.equals(lineId) && each.current === 'blocked',
    );
  }

  async blockedIn(
    workspaceId: { value: string },
    repository: string,
  ): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) =>
        each.workspaceId.value === workspaceId.value &&
        each.repository?.value.toLowerCase() === repository.toLowerCase() &&
        each.current === 'blocked',
    );
  }

  async due(
    state: 'opening' | 'blocked' | 'closing',
    now: Date,
  ): Promise<ConfigPullRequest[]> {
    return [...this.stored.values()].filter(
      (each) => each.current === state && each.isDue(now),
    );
  }

  async add(added: ConfigPullRequest): Promise<void> {
    const { searchId, candidateId } = added;

    if (
      (searchId &&
        candidateId &&
        (await this.forCandidate(searchId, candidateId))) ||
      (added.isOpen && (await this.openAtStation(added.station.stationId)))
    ) {
      throw new ConfigPullRequestVersionConflictError(added.id.value);
    }

    this.events.push(...added.pullEvents());
    this.stored.set(added.id.value, added);
  }

  async save(saved: ConfigPullRequest): Promise<void> {
    const existing = this.stored.get(saved.id.value);

    if (!existing || existing.version !== saved.version) {
      throw new ConfigPullRequestVersionConflictError(saved.id.value);
    }

    this.events.push(...saved.pullEvents());

    if (saved.isDeleted) {
      this.stored.delete(saved.id.value);
      return;
    }

    this.stored.set(
      saved.id.value,
      ConfigPullRequest.rehydrate({
        id: saved.id,
        origin: saved.origin,
        station: saved.station,
        stationKey: saved.stationKey,
        candidateName: saved.candidateName,
        branch: saved.branch,
        stage: saved.stage,
        retries: saved.retries,
        lastCommit: saved.lastCommit,
        madeFiles: saved.madeFiles,
        canaryRoute: saved.canaryRoute,
        createdAt: saved.createdAt,
        updatedAt: saved.updatedAt,
        version: saved.version + 1,
      }),
    );
  }
}

export class InMemoryChecks implements ReplayCheckRepository {
  readonly stored = new Map<string, ReplayCheck>();

  constructor(
    private readonly events: DomainEvent[],
    private readonly replays: ReadonlyMap<string, Replay> = new Map(),
  ) {}

  find = async (id: { value: string }): Promise<ReplayCheck | null> =>
    this.stored.get(id.value) ?? null;

  dispatchingAtStation = async (stationId: StationId): Promise<ReplayCheck[]> =>
    [...this.stored.values()].filter(
      (each) =>
        each.station.stationId.equals(stationId) &&
        each.replayId !== null &&
        (this.replays.get(each.replayId.value)?.isDispatching ?? false),
    );

  locked = this.find;

  ofChange = async (
    stationId: StationId,
    change: CheckedChange,
  ): Promise<ReplayCheck[]> =>
    [...this.stored.values()].filter(
      (each) =>
        each.station.stationId.equals(stationId) && each.change.equals(change),
    );

  ofPullRequest = async (
    stationId: StationId,
    pullRequest: number,
  ): Promise<ReplayCheck[]> =>
    [...this.stored.values()].filter(
      (each) =>
        each.station.stationId.equals(stationId) &&
        each.ref.pullRequest === pullRequest,
    );

  awaitingBaseline = async (): Promise<ReplayCheck[]> =>
    [...this.stored.values()].filter((each) => each.awaitsBaseline);

  awaitingBaselineOfSet = async (setId: ReplaySetId): Promise<ReplayCheck[]> =>
    [...this.stored.values()].filter(
      (each) => each.awaitsBaseline && each.setId.equals(setId),
    );

  ofTeam = async (): Promise<ReplayCheck[]> => [...this.stored.values()];

  ofSet = async (): Promise<ReplayCheck[]> => [...this.stored.values()];

  ofReplay = async (
    setId: ReplaySetId,
    replayId: ReplayId,
  ): Promise<ReplayCheck | null> =>
    [...this.stored.values()].find(
      (each) =>
        each.setId.equals(setId) && (each.replayId?.equals(replayId) ?? false),
    ) ?? null;

  pageOfSet = async (
    _setId: unknown,
    page: { before: { value: string } | null; limit: number },
  ): Promise<ReplayCheck[]> => {
    const newest = [...this.stored.values()].reverse();
    const from = page.before
      ? newest.findIndex((each) => each.id.value === page.before?.value) + 1
      : 0;

    return page.before && from === 0
      ? []
      : newest.slice(from, from + page.limit);
  };

  add = async (check: ReplayCheck): Promise<void> => {
    this.events.push(...check.pullEvents());
    this.stored.set(check.id.value, check);
  };

  save = async (check: ReplayCheck): Promise<void> => {
    if (this.stored.get(check.id.value)?.version !== check.version) {
      throw new ReplayCheckVersionConflictError(check.id.value);
    }

    this.events.push(...check.pullEvents());

    if (check.isDeleted) {
      this.stored.delete(check.id.value);
    } else {
      this.stored.set(
        check.id.value,
        ReplayCheck.rehydrate({
          id: check.id,
          station: check.station,
          stationKey: check.stationKey,
          setId: check.setId,
          setEntries: check.setEntries,
          attempt: check.attempt,
          candidateId: check.candidateId,
          replayId: check.replayId,
          reused: check.reused,
          ref: check.ref,
          liveFingerprint: check.liveFingerprint,
          candidateFingerprint: check.candidateFingerprint,
          liveHashes: check.liveHashes,
          candidateHashes: check.candidateHashes,
          threshold: check.threshold,
          repeats: check.repeats,
          scoringPinnedToLive: check.scoringPinnedToLive,
          baseline: check.baseline,
          aim: check.aim,
          stoppedAt: check.stoppedAt,
          supersededAt: check.supersededAt,
          createdAt: check.createdAt,
          version: check.version + 1,
        }),
      );
    }
  };
}

export class InMemoryReplayRunDecisions implements ReplayRunDecisionRepository {
  readonly decisions = new Map<string, ReplayRunDecision>();
  readonly decidedAt = new Map<string, Date>();
  readonly deletedReplays = new Set<string>();
  now = new Date('2026-11-07T12:00:00.000Z');

  find = async (runId: RunId): Promise<ReplayRunDecision | null> =>
    this.decisions.get(runId.value) ?? null;

  ofTeam = async (teamId: TeamId): Promise<ReplayRunDecision[]> =>
    [...this.decisions.values()].filter((each) =>
      each.owner.teamId.equals(teamId),
    );

  ofReplay = async (replayId: ReplayId): Promise<ReplayRunDecision[]> =>
    [...this.decisions.values()].filter((each) =>
      each.owner.replayId.equals(replayId),
    );

  ofDeletedReplays = async (
    decidedBefore: Date,
    limit: number,
  ): Promise<ReplayRunDecision[]> =>
    [...this.decisions.values()]
      .filter(
        (each) =>
          this.deletedReplays.has(each.owner.replayId.value) &&
          (this.decidedAt.get(each.runId.value) ?? this.now) < decidedBefore,
      )
      .slice(0, limit);

  add = async (decision: ReplayRunDecision): Promise<void> => {
    if (this.decisions.has(decision.runId.value)) {
      throw new ReplayRunDecisionVersionConflictError(decision.runId);
    }
    this.decisions.set(decision.runId.value, decision);
    this.decidedAt.set(decision.runId.value, this.now);
  };

  save = async (decision: ReplayRunDecision): Promise<void> => {
    if (
      this.decisions.get(decision.runId.value)?.version !== decision.version
    ) {
      throw new ReplayRunDecisionVersionConflictError(decision.runId);
    }
    if (decision.isDeleted) {
      this.decisions.delete(decision.runId.value);
      this.decidedAt.delete(decision.runId.value);
      return;
    }
    this.decisions.set(
      decision.runId.value,
      ReplayRunDecision.rehydrate({
        runId: decision.runId,
        owner: decision.owner,
        decided: decision.decided,
        unreplayableReason: decision.unreplayableReason,
        trial: decision.trial,
        version: decision.version + 1,
      }),
    );
  };
}
