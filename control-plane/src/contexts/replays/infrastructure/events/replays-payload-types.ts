import { ReplayEntry } from '@replays/domain/entities/replay-entry.entity';
import { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import { CanaryStarted } from '@replays/domain/events/canary-started.event';
import { ChangeJudged } from '@replays/domain/events/change-judged.event';
import { ChangeJudgingFailed } from '@replays/domain/events/change-judging-failed.event';
import { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import { ConfigPullRequestRequested } from '@replays/domain/events/config-pull-request-requested.event';
import { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import { ConfigPullRequestUnblocked } from '@replays/domain/events/config-pull-request-unblocked.event';
import { OwnWorkJudged } from '@replays/domain/events/own-work-judged.event';
import { OwnWorkRechecked } from '@replays/domain/events/own-work-rechecked.event';
import { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import { ReplayCeilingReached } from '@replays/domain/events/replay-ceiling-reached.event';
import { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import { ReplayCheckStopRequested } from '@replays/domain/events/replay-check-stop-requested.event';
import { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import { ReplayLetGoOfSet } from '@replays/domain/events/replay-let-go-of-set.event';
import { ReplayRecheckRequested } from '@replays/domain/events/replay-recheck-requested.event';
import { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import { ReplayResumed } from '@replays/domain/events/replay-resumed.event';
import { ReplaySetCreated } from '@replays/domain/events/replay-set-created.event';
import { ReplaySetDeleted } from '@replays/domain/events/replay-set-deleted.event';
import { ReplaySetEntriesChanged } from '@replays/domain/events/replay-set-entries-changed.event';
import { ReplaySetStationGone } from '@replays/domain/events/replay-set-station-gone.event';
import { ReplaySideBySideJudgingRequested } from '@replays/domain/events/replay-side-by-side-judging-requested.event';
import { ReplaySpendChanged } from '@replays/domain/events/replay-spend-changed.event';
import { ReplayStarted } from '@replays/domain/events/replay-started.event';
import { ReplayStopRequested } from '@replays/domain/events/replay-stop-requested.event';
import { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchDeleted } from '@replays/domain/events/search-deleted.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import { SearchHoldingOutRequested } from '@replays/domain/events/search-holding-out-requested.event';
import { SearchIterationRequested } from '@replays/domain/events/search-iteration-requested.event';
import { SearchMonthNearlySpent } from '@replays/domain/events/search-month-nearly-spent.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import { SearchStarted } from '@replays/domain/events/search-started.event';
import { SearchStopRequested } from '@replays/domain/events/search-stop-requested.event';
import { SideBySideJudged } from '@replays/domain/events/side-by-side-judged.event';
import { SideBySideJudgingFailed } from '@replays/domain/events/side-by-side-judging-failed.event';
import { StationCalibrationChanged } from '@replays/domain/events/station-calibration-changed.event';
import { StationSearchSkipped } from '@replays/domain/events/station-search-skipped.event';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { AskedPush } from '@replays/domain/value-objects/asked-push.vo';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { ChangeStackId } from '@replays/domain/value-objects/change-stack-id.vo';
import { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import { Citation } from '@replays/domain/value-objects/citation.vo';
import { ConfigPullRequestDetail } from '@replays/domain/value-objects/config-pull-request-detail.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { DispatchPool } from '@replays/domain/value-objects/dispatch-pool.vo';
import { EntryJudging } from '@replays/domain/value-objects/entry-judging.vo';
import { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import {
  EntryPairing,
  PairVerdict,
} from '@replays/domain/value-objects/entry-pairing.vo';
import { FailureCause } from '@replays/domain/value-objects/failure-cause.vo';
import { HealthSampleGroup } from '@replays/domain/value-objects/health-sample-group.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { JudgeReason } from '@replays/domain/value-objects/judge-reason.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { MovesOnWords } from '@replays/domain/value-objects/moves-on-words.vo';
import { OracleReference } from '@replays/domain/value-objects/oracle-reference.vo';
import { PairReason } from '@replays/domain/value-objects/pair-reason.vo';
import { PairingReference } from '@replays/domain/value-objects/pairing-reference.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { PlannedChanges } from '@replays/domain/value-objects/planned-changes.vo';
import { PlannedHookDocument } from '@replays/domain/value-objects/planned-hook-document.vo';
import { PlannedLine } from '@replays/domain/value-objects/planned-line.vo';
import { PlannedMemorySets } from '@replays/domain/value-objects/planned-memory-sets.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayStartDetail } from '@replays/domain/value-objects/replay-start-detail.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { ReplayedCandidate } from '@replays/domain/value-objects/replayed-candidate.vo';
import { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import { ReplayedPeriod } from '@replays/domain/value-objects/replayed-period.vo';
import { ReplaysRequester } from '@replays/domain/value-objects/replays-requester.vo';
import { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchGate } from '@replays/domain/value-objects/search-gate.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchIteration } from '@replays/domain/value-objects/search-iteration.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import { SearchStartDetail } from '@replays/domain/value-objects/search-start-detail.vo';
import { SeedCandidate } from '@replays/domain/value-objects/seed-candidate.vo';
import { SetSnapshot } from '@replays/domain/value-objects/set-snapshot.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import { SkippedHook } from '@replays/domain/value-objects/skipped-hook.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { StationPath } from '@replays/domain/value-objects/station-path.vo';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
export const REPLAYS_PAYLOAD_TYPES = [
  TeamJudge,
  CanaryStarted,
  CanaryEnded,
  CanaryId,
  ChangeJudgingRound,
  SideBySideJudgingRound,
  ChangeJudged,
  ChangeJudgingFailed,
  SideBySideJudged,
  SideBySideJudgingFailed,
  CandidateId,
  CandidateName,
  CalibrationStandard,
  CandidateScoring,
  ChangeChecks,
  EntryJudging,
  EntryMeasures,
  MeteredUse,
  SkippedHook,
  EntryPairing,
  PairVerdict,
  ReplayEntryConcluded,
  ReplaySideBySideJudgingRequested,
  JudgeVerdict,
  JudgingFailure,
  JudgeReason,
  Citation,
  PairReason,
  ModelSpent,
  ReplayEntry,
  ReplayId,
  ReplayOutcome,
  ReplaySetEntry,
  AcceptedReference,
  ReplaySetId,
  ReplayStartDetail,
  RunEnd,
  Money,
  StationPath,
  StationBlock,
  StationChanges,
  StationFingerprint,
  PlannedRef,
  HeldOutSplit,
  PatternAim,
  SearchGate,
  Hypothesis,
  SearchAgent,
  SearchBudget,
  FailureCause,
  ReflectedTask,
  SearchId,
  SearchIteration,
  SearchProposal,
  SearchReplay,
  SearchAsk,
  SearchRequest,
  SearchStartDetail,
  OracleReference,
  PairingReference,
  SetSnapshot,
  ChangeStackId,
  CheckedChange,
  DispatchPool,
  ReplayedCandidate,
  ReplayedHooks,
  PlannedHookDocument,
  SeedCandidate,
  SetUsers,
  ReplaySetEntriesChanged,
  ReplaySetCreated,
  ReplaySetDeleted,
  ReplaySetStationGone,
  ReplayStopped,
  ReplayDeleted,
  MovesOnWords,
  HealthSampleGroup,
  ReplaysRequester,
  ReplayCeilingReached,
  ReplayRecheckRequested,
  ReplayRejudgingRequested,
  ReplayBaselineRequested,
  ReplayJudgingRequested,
  ReplayStarted,
  OwnWorkJudged,
  OwnWorkRechecked,
  ReplayStopRequested,
  ReplayResumed,
  ReplayEnded,
  ReplayLetGoOfSet,
  ReplaySpendChanged,
  SearchDeleted,
  SearchEnded,
  SearchHoldingOutRequested,
  SearchGateSettled,
  SearchIterationRequested,
  SearchStarted,
  SearchStopRequested,
  SearchCandidatePicked,
  SearchPickDeclined,
  SearchReplaysPlanned,
  StationCalibrationChanged,
  StationSearchSkipped,
  SearchMonthNearlySpent,
  ReplayCheckId,
  AskedPush,
  ReplayThreshold,
  ReusedReplays,
  SearchPolicy,
  ReplayedPeriod,
  ReplayCheckStarted,
  ReplayCheckStopRequested,
  StationHashes,
  PlannedLine,
  PlannedMemorySets,
  PlannedChanges,
  ConfigPullRequestId,
  JudgeProposalId,
  ConfigPullRequestDetail,
  CeilingRaise,
  JudgeBudgetWait,
  ConfigPullRequestReason,
  ConfigPullRequestRequested,
  ConfigPullRequestOpened,
  ConfigPullRequestFailed,
  ConfigPullRequestBlocked,
  ConfigPullRequestUnblocked,
  ConfigPullRequestReopened,
  ConfigPullRequestMerged,
  ConfigPullRequestReverted,
  ConfigPullRequestClosed,
] as const;
