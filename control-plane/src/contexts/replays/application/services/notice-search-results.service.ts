import type { LinesPort } from '@replays/application/ports/lines.port';
import type { SearchNoticesPort } from '@replays/application/ports/search-notices.port';
import { flagsOf } from '@replays/application/rendering/candidate-checks.text';
import {
  ceilingRaiseFailedNotice,
  ceilingRaiseWaitsNotice,
} from '@replays/application/rendering/ceiling-raise-failed.text';
import type { NoticeWords } from '@replays/application/rendering/reflection-notice';
import {
  type FlaggedCandidate,
  type PickedResult,
  type RequestedResult,
  type SearchSummary,
  SearchResultWording,
  type SpentShare,
  type TaskScore,
} from '@replays/application/rendering/search-result-notice';
import { shownReasonOf } from '@replays/application/rendering/shown-reason.text';
import { calibrationCaveatText } from '@replays/application/rendering/skip-advice';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { SearchFindings } from '@replays/application/services/search-findings.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import type { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import type { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import type { ConfigPullRequestUnblocked } from '@replays/domain/events/config-pull-request-unblocked.event';
import type { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import type { SearchMonthNearlySpent } from '@replays/domain/events/search-month-nearly-spent.event';
import type { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import type { StationSearchSkipped } from '@replays/domain/events/station-search-skipped.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { leftToAPerson } from '@replays/domain/services/hiding-checks';
import { replayChecksOf } from '@replays/domain/services/replay-checks';
import { totalsOf } from '@replays/domain/services/replay-results';
import { gateShortfallOf } from '@replays/domain/services/search-ask-progress';
import { comparedOn } from '@replays/domain/services/search-picks';
import { proofFor } from '@replays/domain/services/search-proofs';
import { nextMonthStartOf } from '@replays/domain/services/search-schedule';
import {
  type SearchScores,
  changesAmong,
  costsPerRunOf,
  scoresOf,
} from '@replays/domain/services/search-scores';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { isLastingSkip } from '@replays/domain/value-objects/search-skip-reason';
import { isCutShort } from '@replays/domain/value-objects/search-stop-reason';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const RESULT = 'result';

// Apart from how it ended: this advice ends with the wait.
const waitsAbout = (id: ConfigPullRequestId): string =>
  `waits for its file ${id.value}`;

const replayIn = (replays: readonly Replay[], id: ReplayId): Replay | null =>
  replays.find((each) => each.id.equals(id)) ?? null;

const searchedScoreOf = (
  search: Search,
  replay: Replay | null,
): TaskScore | null => {
  if (!replay) {
    return null;
  }

  const totals = totalsOf(replay.outcome(), search.split.searchedRuns);

  return {
    successRate: totals.successRate,
    tasks: search.split.searchedRuns.length,
    tasksScored: totals.tasksScored,
  };
};

const spentShareOf = (replay: Replay | null): SpentShare | null =>
  replay && { spent: replay.charged.amount, share: replay.ceiling.amount };

interface Scored {
  readonly search: Search;
  readonly replays: readonly Replay[];
  readonly scores: SearchScores;
  readonly candidates: readonly Candidate[];
}

const flaggedOf = ({
  search,
  scores,
  candidates,
}: Scored): readonly FlaggedCandidate[] =>
  search.proposals.flatMap((proposal) => {
    const hiding =
      candidates.find((each) => each.id.equals(proposal.candidateId))?.search
        ?.hiding ?? [];
    const observability =
      scores.candidates.find((each) =>
        each.candidateId.equals(proposal.candidateId),
      )?.observability ?? null;

    return leftToAPerson(hiding, observability)
      ? [
          {
            name: proposal.name.value,
            flags: flagsOf({ hiding, observability }),
          },
        ]
      : [];
  });

export class NoticeSearchResults {
  constructor(
    private readonly searches: SearchRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly candidates: CandidateRepository,
    private readonly replays: ReplayRepository,
    private readonly healths: SetHealths,
    private readonly findings: SearchFindings,
    private readonly lines: LinesPort,
    private readonly notices: SearchNoticesPort,
    private readonly calibrations: Pick<ReplayCalibrations, 'caveatAt'>,
  ) {}

  pullRequestOpened(event: ConfigPullRequestOpened): Promise<void> {
    return this.ofPullRequest(event.pullRequestId, (search, picked) =>
      this.notified(
        search,
        SearchResultWording.opened(picked),
        event.url.value,
        null,
      ),
    );
  }

  async pullRequestFailed(event: ConfigPullRequestFailed): Promise<void> {
    await this.raiseFailed(event);
    await this.ofPullRequest(event.pullRequestId, (search, picked) =>
      this.notified(
        search,
        SearchResultWording.failed(picked, shownReasonOf(event.reason)),
        null,
        null,
      ),
    );
  }

  private async raiseFailed(event: ConfigPullRequestFailed): Promise<void> {
    const pullRequest = await this.pullRequests.find(event.pullRequestId);
    const raise = pullRequest?.ceilingRaise;

    if (!pullRequest || !raise) {
      return;
    }

    const { lineId, stationId } = pullRequest.station;

    await this.notices.advise({
      workspaceId: pullRequest.workspaceId,
      teamId: pullRequest.teamId,
      lineId,
      stationId,
      about: `ceiling raise failed ${pullRequest.id.value}`,
      ...ceilingRaiseFailedNotice(raise.ceiling, event.reason),
    });
  }

  async pullRequestBlocked(event: ConfigPullRequestBlocked): Promise<void> {
    const pullRequest = await this.pullRequests.find(event.pullRequestId);

    // Heard of late, the wait may be over: nothing would end the advice then.
    if (pullRequest?.current !== 'blocked') {
      return;
    }

    const raise = pullRequest.ceilingRaise;

    if (raise) {
      await this.waitAdvised(
        pullRequest,
        ceilingRaiseWaitsNotice(raise.ceiling, event.reason),
        event.at,
      );
      return;
    }

    await this.ofPullRequest(pullRequest.id, (_search, picked) =>
      this.waitAdvised(
        pullRequest,
        SearchResultWording.blocked(picked, event.reason.message),
        event.at,
      ),
    );
  }

  async pullRequestUnblocked(event: ConfigPullRequestUnblocked): Promise<void> {
    const pullRequest = await this.pullRequests.find(event.pullRequestId);

    if (pullRequest) {
      await this.notices.endAdvice(
        {
          teamId: pullRequest.teamId,
          stationId: pullRequest.station.stationId,
          about: waitsAbout(pullRequest.id),
        },
        event.at,
      );
    }
  }

  private waitAdvised(
    pullRequest: ConfigPullRequest,
    words: NoticeWords,
    since: Date,
  ): Promise<void> {
    const { lineId, stationId } = pullRequest.station;

    return this.notices.adviseUntilEnded(
      {
        workspaceId: pullRequest.workspaceId,
        teamId: pullRequest.teamId,
        lineId,
        stationId,
        about: waitsAbout(pullRequest.id),
        ...words,
      },
      since,
    );
  }

  async requestersOfDecline(event: SearchPickDeclined): Promise<void> {
    // A newer search of the station has the newer result, and its requesters get that one (R11-P1-104).
    if (event.reason === 'superseded') {
      return;
    }

    const stoppedFor =
      (await this.searches.find(event.searchId))?.gateStoppedFor ?? null;

    await this.toRequesters(
      event.searchId,
      null,
      (stationName, lines, summary) =>
        stoppedFor
          ? SearchResultWording.stopped(stationName, stoppedFor, lines, summary)
          : SearchResultWording.declined(
              stationName,
              event.reason,
              lines,
              summary,
            ),
    );
  }

  async requestersOfOtherPick(event: SearchCandidatePicked): Promise<void> {
    const search = await this.searches.find(event.searchId);
    const picked = search?.proposals.find((each) =>
      each.candidateId.equals(event.candidateId),
    );

    if (!picked) {
      return;
    }

    await this.toRequesters(
      event.searchId,
      event.candidateId,
      (stationName, lines, summary) =>
        SearchResultWording.pickedOther(
          stationName,
          picked.name.value,
          lines,
          summary,
        ),
    );
  }

  async requestersOfStop(event: SearchEnded): Promise<void> {
    const { stopReason } = event;

    if (event.state !== 'stopped' || !isCutShort(stopReason)) {
      return;
    }

    await this.toRequesters(
      event.searchId,
      null,
      (stationName, lines, summary) =>
        SearchResultWording.stopped(stationName, stopReason, lines, summary),
    );
  }

  async pickDeclined(event: SearchPickDeclined): Promise<void> {
    // A superseded pick ended a search that finished long ago: the newer search advises, if it must.
    const search =
      event.reason === 'superseded'
        ? null
        : await this.searches.find(event.searchId);
    // Nor does one whose gate was stopped advise, as no other stopped search does.
    const fixes =
      search?.gateStoppedFor === null
        ? await this.findings.stallFixesOf(search)
        : [];

    if (!search || fixes.length === 0) {
      return;
    }

    const { lineId, stationId } = search.station;

    await this.notices.advise({
      workspaceId: search.workspaceId,
      teamId: search.teamId,
      lineId,
      stationId,
      about: `stalled ${search.id.value}`,
      ...SearchResultWording.stalled(await this.stationNameOf(search), fixes),
    });
  }

  async leftToAPerson(event: SearchPickDeclined): Promise<void> {
    const search =
      event.reason === 'needs-a-person'
        ? await this.searches.find(event.searchId)
        : null;

    if (!search) {
      return;
    }

    const flagged = flaggedOf(await this.scored(search));
    const { lineId, stationId } = search.station;

    if (flagged.length === 0) {
      return;
    }

    await this.notices.advise({
      workspaceId: search.workspaceId,
      teamId: search.teamId,
      lineId,
      stationId,
      about: `needs a person ${search.id.value}`,
      ...SearchResultWording.needsAPerson(
        await this.stationNameOf(search),
        flagged,
      ),
    });
  }

  monthNearlySpent(event: SearchMonthNearlySpent): Promise<void> {
    return this.notices.advise({
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      lineId: event.lineId,
      stationId: event.stationId,
      about: `month nearly spent ${event.lineId.value} ${event.month.toISOString().slice(0, 7)}`,
      ...SearchResultWording.monthNearlySpent({
        committed: event.committed,
        ceiling: event.ceiling,
        sizedFrom: event.sizedFrom,
        nextMonth: nextMonthStartOf(event.month),
      }),
    });
  }

  async skipped(event: StationSearchSkipped): Promise<void> {
    if (!isLastingSkip(event.reason)) {
      return;
    }

    const station = await this.lines.station(event.lineId, event.stationId);

    await this.notices.advise({
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      lineId: event.lineId,
      stationId: event.stationId,
      about: `${event.reason} ${event.at.toISOString()}`,
      ...SearchResultWording.skipped(
        station?.name ?? null,
        event.reason,
        // Skips recorded before the event carried figures have none.
        event.detail ?? null,
      ),
    });
  }

  private async ofPullRequest(
    id: ConfigPullRequestId,
    then: (search: Search, picked: PickedResult) => Promise<void>,
  ): Promise<void> {
    const pullRequest = await this.pullRequests.find(id);
    const searchId = pullRequest?.searchId;
    const candidateId = pullRequest?.candidateId;
    const search = searchId && (await this.searches.find(searchId));

    if (pullRequest && candidateId && search) {
      await then(search, await this.pickedOf(search, pullRequest, candidateId));
    }
  }

  private async pickedOf(
    search: Search,
    pullRequest: ConfigPullRequest,
    candidateId: CandidateId,
  ): Promise<PickedResult> {
    const candidate = await this.candidates.find(candidateId);
    const replays = (await this.replays.ofSearch(search.id)).map((each) =>
      each.outcome(),
    );
    const live = await this.healths.standardAt(search.station);
    const stationName = await this.stationNameOf(search);
    const scores = scoresOf(
      search,
      replays,
      live.minGain,
      changesAmong(candidate ? [candidate] : []),
    );
    const picked = scores.candidates.find((each) =>
      each.candidateId.equals(candidateId),
    );
    const costs = costsPerRunOf(scores, candidateId);
    const caveat = await this.calibrations.caveatAt(search.setId, search.aim);

    return {
      caveat: caveat && calibrationCaveatText(caveat),
      flags: flagsOf({
        hiding: candidate?.search?.hiding ?? [],
        observability: picked?.observability ?? null,
      }),
      objective: search.objective,
      stationName,
      candidateName: pullRequest.candidateName.value,
      changes: [
        ...new Set(
          candidate?.changedFrom.changes.map((each) => each.part) ?? [],
        ),
      ],
      heldOutGain: picked?.heldOutGain?.gain ?? null,
      costPerRun: costs.candidate,
      liveCostPerRun: costs.live,
      currency: search.budget.ceiling.currency,
      proof: proofFor(search.pick?.proofs, candidateId),
      forCanary: pullRequest.canaryRoute,
      controlUntold: search.controlUntold,
      replaysUntrusted: search.aim?.replaysUntrusted === true,
    };
  }

  private async toRequesters(
    searchId: SearchId,
    picked: CandidateId | null,
    words: (
      stationName: string | null,
      lines: readonly RequestedResult[],
      summary: SearchSummary,
    ) => NoticeWords,
  ): Promise<void> {
    const search = await this.searches.find(searchId);

    if (!search) {
      return;
    }

    const isPicked = (candidateId: CandidateId): boolean =>
      picked?.equals(candidateId) ?? false;
    const requesters = search.requesters.filter(
      (requester) =>
        !search.requested.some(
          (each) =>
            each.requestedBy.equals(requester) && isPicked(each.candidateId),
        ),
    );

    if (requesters.length === 0) {
      return;
    }

    const stationName = await this.stationNameOf(search);
    const scored = await this.scored(search);
    const summary = this.summaryOf(scored);
    const results = this.requestedResultsOf(scored);

    for (const requester of requesters) {
      await this.notified(
        search,
        words(
          stationName,
          results
            .filter((each) => each.requestedBy.equals(requester))
            .map((each) => each.result),
          summary,
        ),
        null,
        requester,
      );
    }
  }

  private async scored(search: Search): Promise<Scored> {
    const replays = await this.replays.ofSearch(search.id);
    const live = await this.healths.standardAt(search.station);
    const candidates = await this.candidates.findMany(
      search.proposals.map((each) => each.candidateId),
    );

    return {
      search,
      replays,
      scores: scoresOf(
        search,
        replays.map((each) => each.outcome()),
        live.minGain,
        changesAmong(candidates),
      ),
      candidates,
    };
  }

  private summaryOf(scored: Scored): SearchSummary {
    const { search, replays, scores } = scored;
    const seed = replayIn(replays, search.seed.replay.replayId);

    return {
      currency: search.budget.ceiling.currency,
      ceiling: search.budget.ceiling.amount,
      spent: search.spentWithJudging.amount,
      stopReason: search.stopReason,
      candidateFinished: scores.candidates.some((each) => each.finished),
      inconclusiveOn:
        search.pick?.outcome === 'declined' &&
        search.pick.reason === 'inconclusive'
          ? (search.pick.compared ?? 0)
          : null,
      cutByCeiling: search.cutByCeiling,
      gateShort: gateShortfallOf(search),
      live: {
        replayed: search.seed.replay.end,
        calibrates: search.calibrates,
        tasks: search.split.runs,
        repeats: seed?.repeats ?? search.budget.seedRepeats,
        searched: searchedScoreOf(search, seed),
        spent: spentShareOf(seed),
      },
      checks: replayChecksOf(replays.map((each) => each.outcome())),
      flagged: flaggedOf(scored),
      sized: search.budget.sizedFrom && {
        ran: search.budget,
        from: search.budget.sizedFrom,
      },
      proofs: search.proposals.flatMap((proposal) => {
        const proof = proofFor(search.pick?.proofs, proposal.candidateId);

        // Only those the gate tested: held out, or compared on a control task.
        return proof && (proof.pattern !== null || proof.control.tasks > 0)
          ? [{ name: proposal.name.value, proof }]
          : [];
      }),
    };
  }

  private requestedResultsOf({ search, replays, scores }: Scored): readonly {
    readonly requestedBy: UserId;
    readonly result: RequestedResult;
  }[] {
    return search.requested.map((each) => {
      const scored = scores.candidates.find((one) =>
        one.candidateId.equals(each.candidateId),
      );
      const proposal = search.proposals.find((one) =>
        one.candidateId.equals(each.candidateId),
      );
      const replay = proposal
        ? replayIn(replays, proposal.replay.replayId)
        : null;
      const costs = costsPerRunOf(scores, each.candidateId);

      return {
        requestedBy: each.requestedBy,
        result: {
          objective: search.objective,
          candidateName: each.name.value,
          replayed: proposal ? (proposal.replay.end ?? 'unfinished') : null,
          heldOutGain: scored?.heldOutGain?.gain ?? null,
          searchedGain: scored?.searchedGain?.gain ?? null,
          searched: searchedScoreOf(search, replay),
          spent: spentShareOf(replay),
          costPerRun: costs.candidate,
          liveCostPerRun: costs.live,
          currency: search.budget.ceiling.currency,
          compared: scored ? comparedOn(scored) : 0,
        },
      };
    });
  }

  private async stationNameOf(search: Search): Promise<string | null> {
    const { lineId, stationId } = search.station;

    return (await this.lines.station(lineId, stationId))?.name ?? null;
  }

  private notified(
    search: Search,
    words: NoticeWords,
    pullRequest: string | null,
    addressee: UserId | null,
  ): Promise<void> {
    const { lineId, stationId } = search.station;

    return this.notices.notify({
      workspaceId: search.workspaceId,
      teamId: search.teamId,
      searchId: search.id,
      addressee,
      lineId,
      stationId,
      about: RESULT,
      pullRequest,
      ...words,
    });
  }
}
