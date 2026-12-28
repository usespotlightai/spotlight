import { ConfigRepositoryError } from '@replays/application/errors/config-repository.error';
import type {
  ConfigCommit,
  ConfigFile,
  ConfigPullRequestOpening,
  ConfigRepositoryPort,
  EarlierConfigPullRequest,
  OpenedConfigPullRequest,
} from '@replays/application/ports/config-repository.port';
import type {
  LinesPort,
  StationView,
} from '@replays/application/ports/lines.port';
import type { PeoplePort } from '@replays/application/ports/people.port';
import type {
  LeftFile,
  StationSourceEdit,
  StationSourceEdited,
  StationSourceEditorPort,
} from '@replays/application/ports/station-source-editor.port';
import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import { CeilingRaiseBody } from '@replays/application/rendering/ceiling-raise-body';
import { configCommitMark } from '@replays/application/rendering/config-commit-mark';
import {
  ConfigPullRequestBody,
  type ConfigPullRequestFacts,
} from '@replays/application/rendering/config-pull-request-body';
import { ConfigRevertBody } from '@replays/application/rendering/config-revert-body';
import { JudgeDraftBody } from '@replays/application/rendering/judge-draft-body';
import { JudgeProposalBody } from '@replays/application/rendering/judge-proposal-body';
import { seededForCanary } from '@replays/application/rendering/pattern-reproduction';
import { calibrationCaveatText } from '@replays/application/rendering/skip-advice';
import { withSourceCautions } from '@replays/application/rendering/source-cautions.text';
import { taskRowsOf } from '@replays/application/rendering/task-rows';
import {
  type FollowConfigPullRequests,
  seenLiveOrLater,
} from '@replays/application/services/follow-config-pull-requests.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { SearchFindings } from '@replays/application/services/search-findings.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { StartCanary } from '@replays/application/services/start-canary.service';
import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type {
  ConfigPullRequest,
  ConfigSourceOf,
  HostClose,
  OpenedPullRequest,
} from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { ConfigPullRequestVersionConflictError } from '@replays/domain/exceptions/config-pull-request-version-conflict.error';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type {
  JudgeProposalRepository,
  JudgeProposalSpendRepository,
} from '@replays/domain/repositories/judge-proposal.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  canaryRouteOf,
  testingWhatItHolds,
} from '@replays/domain/services/canary-route';
import { leftToAPerson } from '@replays/domain/services/hiding-checks';
import { withClaims } from '@replays/domain/services/judge-claim-block';
import { overfitOf } from '@replays/domain/services/overfit';
import { taskComparisons } from '@replays/domain/services/replay-results';
import { proofFor } from '@replays/domain/services/search-proofs';
import {
  NO_REGRESSIONS,
  regressionLimitOf,
} from '@replays/domain/services/search-regressions';
import {
  heldOutPendingFor,
  changesAmong,
  costsPerRunOf,
  scoresOf,
} from '@replays/domain/services/search-scores';
import type { CanaryRoute } from '@replays/domain/value-objects/canary-route';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { CommitSha } from '@replays/domain/value-objects/commit-sha.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import type { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import type { RegressionLimit } from '@replays/domain/value-objects/regression-limit';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { textOfError } from '@shared-kernel/application/services/text-of-error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const CLAIM_MS = 10 * 60_000;

// The limit the pick held the candidate to; a pick from before it was recorded ran under the line's written number, if any.
const appliedLimitOf = (
  proof: CandidateProof | null,
  threshold: ReplayThreshold | null,
): RegressionLimit | null => {
  if (proof?.regressionLimit !== undefined) {
    return proof.regressionLimit;
  }

  return threshold && !threshold.needsSizing ? threshold.limit : null;
};

interface ProposedConfigs {
  readonly basedOn: StationFingerprint;
  readonly proposing: StationFingerprint;
}

// Keeps what was committed: the commit, and the files that are left for new ones in it.
type Committed = (
  commit: string,
  leftFiles: readonly LeftFile[],
) => Promise<void>;

// With a reason: when gone, the search or the station is no longer there, so it fails. Otherwise the file in the repository stops the pick, and the aggregate keeps it.
type Opened =
  | {
      readonly opened: OpenedPullRequest;
      readonly canaryRoute: CanaryRoute | null;
      // As what is kept of it fits the pull request that an earlier try opened.
      readonly held?: ConfigPullRequest;
    }
  // Somebody closed or merged it before Spotlight knew of it.
  | {
      readonly settled: OpenedPullRequest;
      readonly close: HostClose;
      readonly held: ConfigPullRequest;
    }
  | { readonly liveMovedOn: true }
  | {
      readonly reason: ConfigPullRequestReason;
      readonly gone: boolean;
    };

const goneAs = (
  code: ConfigPullRequestReason['code'],
  message: string,
): Extract<Opened, { reason: unknown }> => ({
  reason: ConfigPullRequestReason.of({ code, message }),
  gone: true,
});

const hostedAs = (
  { url, number, hostId, repository }: OpenedConfigPullRequest,
  basedOn: StationFingerprint,
  proposing: StationFingerprint,
): OpenedPullRequest => ({
  url: PullRequestUrl.of(url),
  number,
  hostId,
  repository: Repository.of(repository),
  basedOn,
  proposing,
});

const stoppedBy = (reason: ConfigPullRequestReason): Opened => ({
  reason,
  gone: false,
});

const openedOn = (
  pullRequest: ConfigPullRequest,
  {
    opened,
    canaryRoute,
    held = pullRequest,
  }: Extract<Opened, { opened: unknown }>,
  now: Date,
): ConfigPullRequest => held.open(opened, now, canaryRoute);

export class OpenConfigPullRequests implements PendingJobsPort {
  readonly name = 'Opening config pull requests';

  constructor(
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly searches: SearchRepository,
    private readonly candidates: CandidateRepository,
    private readonly replays: ReplayRepository,
    private readonly lines: LinesPort,
    private readonly trialableRuns: TrialableRunsPort,
    private readonly people: PeoplePort,
    private readonly configs: ConfigRepositoryPort,
    private readonly editor: StationSourceEditorPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly healths: SetHealths,
    private readonly sets: ReplaySetRepository,
    private readonly findings: SearchFindings,
    private readonly canaries: Pick<StartCanary, 'outlook'>,
    private readonly calibrations: Pick<
      ReplayCalibrations,
      'measuredDiscordanceOn' | 'standard' | 'caveatAt'
    >,
    private readonly proposals: JudgeProposalRepository,
    private readonly proposalSpends: JudgeProposalSpendRepository,
    private readonly stationConfigs: Pick<StationConfigs, 'live' | 'validate'>,
    private readonly following: Pick<FollowConfigPullRequests, 'liveSeen'>,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();

    for (const pullRequest of [
      ...(await this.pullRequests.due('opening', now)),
      ...(await this.pullRequests.due('blocked', now)),
    ]) {
      await this.attempt(pullRequest).catch((error: unknown) =>
        this.logger.warn(
          { err: error, pullRequestId: pullRequest.id.value },
          'A config pull request could not be opened',
        ),
      );
    }
  }

  private async attempt(due: ConfigPullRequest): Promise<void> {
    try {
      await this.saved(
        due.claimed(new Date(this.clock.now().getTime() + CLAIM_MS)),
      );
    } catch (error) {
      if (error instanceof ConfigPullRequestVersionConflictError) {
        return;
      }
      throw error;
    }

    const found = await this.pullRequests.find(due.id);

    if (!found) {
      return;
    }

    let pullRequest: ConfigPullRequest = found;

    const committed: Committed = async (commit, leftFiles) => {
      const next = pullRequest.commit(
        CommitSha.of(commit),
        leftFiles.flatMap(({ instead }) => (instead === null ? [] : [instead])),
        this.clock.now(),
      );

      await this.saved(next);
      pullRequest = (await this.pullRequests.find(next.id)) ?? next;
    };
    let opened: Opened;

    try {
      opened = await this.opening(pullRequest, committed);
    } catch (error) {
      if (!(error instanceof ConfigRepositoryError)) {
        this.logger.warn(
          { err: error, pullRequestId: pullRequest.id.value },
          'Opening a config pull request failed; Spotlight retries it later',
        );
        await this.saved(
          pullRequest.tried(textOfError(error), this.clock.now()),
        );
        return;
      }
      // People are not shown its text, but told that it is in the logs.
      if (error.code === 'github-error') {
        this.logger.warn(
          { err: error, pullRequestId: pullRequest.id.value },
          'GitHub refused a config pull request for good',
        );
      }

      opened = stoppedBy(
        ConfigPullRequestReason.of({
          code: error.code,
          message: error.message,
        }),
      );
    }

    const now = this.clock.now();

    await this.saved(
      'settled' in opened
        ? await this.settledOn(opened, now)
        : 'opened' in opened
          ? openedOn(pullRequest, opened, now)
          : 'liveMovedOn' in opened
            ? pullRequest.liveMovedOn(now)
            : opened.gone
              ? pullRequest.failed(opened.reason, now)
              : pullRequest.blocked(opened.reason, now),
    );
  }

  // The change of a merged one may be live already.
  private async settledOn(
    { settled, close, held }: Extract<Opened, { settled: unknown }>,
    now: Date,
  ): Promise<ConfigPullRequest> {
    const next = held.openedAndSettled(settled, close, now);

    return next.current === 'merged'
      ? seenLiveOrLater(this.following, this.logger, next)
      : next;
  }

  private saved(pullRequest: ConfigPullRequest): Promise<void> {
    return this.transaction.inTransaction(() =>
      this.pullRequests.save(pullRequest),
    );
  }

  private async opening(
    pullRequest: ConfigPullRequest,
    committed: Committed,
  ): Promise<Opened> {
    const { repository, path, judgeProposalId } = pullRequest;

    if (!repository || path === null) {
      return goneAs(
        'no-source',
        'The config pull request has no target repository.',
      );
    }

    const source = { repository, path };
    // Before anything that can stop a change: what is on the code host already is known, whatever came of the change since.
    const earlier = await this.earlierOf(pullRequest, repository);

    if (earlier) {
      return this.takenUp(pullRequest, repository, earlier);
    }
    if (judgeProposalId) {
      return this.openingJudge(pullRequest, judgeProposalId, source, committed);
    }
    if (pullRequest.ceilingRaise) {
      return this.openingCeiling(
        pullRequest,
        pullRequest.ceilingRaise,
        source,
        committed,
      );
    }
    if (pullRequest.reverts) {
      return this.openingRevert(
        pullRequest,
        pullRequest.reverts,
        source,
        committed,
      );
    }

    return this.openingPick(pullRequest, source, committed);
  }

  private async pickedOf(pullRequest: ConfigPullRequest): Promise<
    | {
        readonly search: Search;
        readonly station: StationView;
        readonly teamKey: string;
        readonly candidate: Candidate;
        readonly seed: Candidate;
      }
    | Extract<Opened, { reason: unknown }>
  > {
    const { searchId, candidateId } = pullRequest;
    const [search, station, teamKey] = await Promise.all([
      searchId ? this.searches.find(searchId) : null,
      this.lines.station(
        pullRequest.station.lineId,
        pullRequest.station.stationId,
      ),
      this.people.teamKey(pullRequest.teamId),
    ]);

    if (!search || !station || !nonEmpty(teamKey)) {
      return goneAs(
        'block-not-found',
        'The searched station is gone from its line.',
      );
    }

    const { candidate, seed } = await this.candidatesOf(search, candidateId);

    return candidate && seed
      ? { search, station, teamKey, candidate, seed }
      : goneAs(
          'block-not-found',
          'The picked candidate or the seed of the search no longer exists.',
        );
  }

  private async candidatesOf(
    search: Search,
    candidateId: CandidateId | null,
  ): Promise<{
    readonly candidate: Candidate | undefined;
    readonly seed: Candidate | undefined;
  }> {
    const found = candidateId
      ? await this.candidates.findMany([candidateId, search.seed.candidateId])
      : [];

    return {
      candidate: found.find(
        (each) => candidateId !== null && each.id.equals(candidateId),
      ),
      seed: found.find((each) => each.id.equals(search.seed.candidateId)),
    };
  }

  private async openingPick(
    pullRequest: ConfigPullRequest,
    { repository, path }: ConfigSourceOf,
    committed: Committed,
  ): Promise<Opened> {
    const picked = await this.pickedOf(pullRequest);

    if ('reason' in picked) {
      return picked;
    }

    const { search, station, teamKey, candidate, seed } = picked;

    if (pullRequest.current === 'blocked') {
      const { fingerprint } = await this.healths.standardAt(search.station);

      if (fingerprint && !fingerprint.equals(seed.fingerprint)) {
        return { liveMovedOn: true };
      }
    }

    const written = await this.written(pullRequest, {
      repository,
      path,
      teamKey,
      lineKey: station.lineKey,
      stationKey: station.key,
      seed: seed.block,
      candidate: candidate.block,
    });

    if ('reason' in written) {
      return written;
    }

    const { file, edited } = written;

    const facts = await this.factsOf(
      pullRequest,
      search,
      candidate,
      station.lineKey,
      station.key,
      edited,
    );
    const canaryRoute = await this.canaryRouteFor(pullRequest, search, facts);
    const title = ConfigPullRequestBody.titleOf(facts);

    const opened = await this.onHost(pullRequest, repository, committed, {
      base: file.commit,
      message: `${title}\n\nPicked from a Spotlight search of the ${station.key} station.`,
      edited,
      title,
      body: withSourceCautions(
        ConfigPullRequestBody.of({
          ...facts,
          forCanary: canaryRoute
            ? {
                shows: search.controlUntold
                  ? null
                  : (search.aim?.shows ?? null),
                route: canaryRoute,
                seeded: search.aim ? seededForCanary(search.aim) : null,
                replaysUntrusted: search.aim?.replaysUntrusted === true,
              }
            : null,
          judgedClaim: search.aim?.judgedClaim ?? null,
          claimMarks: search.aim?.claimMarks ?? null,
        }),
        {
          teamKey,
          lineKey: station.lineKey,
          cautions: edited.cautions,
          leftFiles: edited.leftFiles,
          movedComments: edited.movedComments,
        },
      ),
    });

    return {
      opened: hostedAs(opened, seed.fingerprint, candidate.fingerprint),
      canaryRoute,
    };
  }

  // What else an edit of the file can reach: the other files under its folder, and where the repository has more.
  private async around(
    pullRequest: ConfigPullRequest,
    repository: Repository,
    { path, commit }: ConfigFile,
  ): Promise<Pick<StationSourceEdit, 'configFiles' | 'repositoryPaths'>> {
    const { workspaceId } = pullRequest;
    const configFiles = await this.configs.filesUnder(
      workspaceId,
      repository,
      path.slice(0, Math.max(path.lastIndexOf('/'), 0)),
      commit,
    );

    return {
      configFiles: configFiles.filter((each) => each.path !== path),
      repositoryPaths: await this.configs.pathsAt(
        workspaceId,
        repository,
        commit,
      ),
    };
  }

  // The one that an earlier try opened, when its server or GitHub's answer was lost: another would ask people the same again. Only a try that kept its commit can have opened one, so no other asks GitHub.
  private async earlierOf(
    pullRequest: ConfigPullRequest,
    repository: Repository,
  ): Promise<EarlierConfigPullRequest | null> {
    return pullRequest.lastCommit === null
      ? null
      : this.configs.newestFrom(
          pullRequest.workspaceId,
          repository,
          pullRequest.branch,
        );
  }

  // What people wrote on its branch since stays, and so does its text.
  private async takenUp(
    pullRequest: ConfigPullRequest,
    repository: Repository,
    earlier: EarlierConfigPullRequest,
  ): Promise<Opened> {
    const change = await this.changeOf(pullRequest);

    if (!change) {
      return goneAs(
        'block-not-found',
        'What its pull request changes is gone from Spotlight.',
      );
    }

    const opened = hostedAs(earlier, change.basedOn, change.proposing);
    const held = await this.heldBy(pullRequest, earlier);

    if (earlier.state !== 'open') {
      return {
        settled: opened,
        close: {
          merged: earlier.state === 'merged',
          at: earlier.closedAt ?? this.clock.now(),
        },
        held,
      };
    }

    const route = await this.canaryRouteOfTakenUp(pullRequest);

    if (!route || route.kind === 'person') {
      return { opened, canaryRoute: route, held };
    }

    const head = await this.configs.ownHead(
      pullRequest.workspaceId,
      repository,
      pullRequest.branch,
      { mark: configCommitMark(pullRequest.id), kept: pullRequest.lastCommit },
    );

    return {
      opened,
      canaryRoute: testingWhatItHolds(route, head !== null),
      held:
        head === null
          ? held
          : held.holding(CommitSha.of(head), this.clock.now()),
    };
  }

  // Only the commit that was kept is known to have made its files. Whoever made none need not ask GitHub.
  private async heldBy(
    pullRequest: ConfigPullRequest,
    { repository, number }: EarlierConfigPullRequest,
  ): Promise<ConfigPullRequest> {
    if (pullRequest.madeFiles.length === 0) {
      return pullRequest;
    }

    const { head } = await this.configs.statusOf(pullRequest.workspaceId, {
      repository: Repository.of(repository),
      number,
    });

    return head === pullRequest.lastCommit
      ? pullRequest
      : pullRequest.withoutMadeFiles();
  }

  private async canaryRouteOfTakenUp(
    pullRequest: ConfigPullRequest,
  ): Promise<CanaryRoute | null> {
    const picked = pullRequest.candidateId
      ? await this.pickedOf(pullRequest)
      : null;

    if (!picked || 'reason' in picked || !picked.search.goesToCanary) {
      return null;
    }

    const { search, candidate, station } = picked;

    return this.canaryRouteFor(
      pullRequest,
      search,
      await this.factsOf(
        pullRequest,
        search,
        candidate,
        station.lineKey,
        station.key,
        { unchecked: [], drifted: [] },
      ),
    );
  }

  private async canaryRouteFor(
    pullRequest: ConfigPullRequest,
    search: Search,
    { changes, proof, checks }: Omit<ConfigPullRequestFacts, 'forCanary'>,
  ): Promise<CanaryRoute | null> {
    return search.goesToCanary
      ? canaryRouteOf(await this.canaries.outlook(pullRequest), {
          aim: search.aim,
          changes,
          proof,
          needsAPerson: leftToAPerson(checks.hiding, checks.observability),
        })
      : null;
  }

  // The configs before and after a change that is on the code host, also when the live config moved on or has it already. Null when they are gone.
  private async changeOf(
    pullRequest: ConfigPullRequest,
  ): Promise<ProposedConfigs | null> {
    const { searchId, candidateId, reverts, judgeProposalId } = pullRequest;

    if (judgeProposalId) {
      return this.changeOfJudge(pullRequest, judgeProposalId);
    }
    if (reverts) {
      const pick = await this.pullRequests.find(reverts);

      return pick?.proposing && pick.basedOn
        ? { basedOn: pick.proposing, proposing: pick.basedOn }
        : null;
    }
    if (pullRequest.ceilingRaise) {
      const live = await this.liveAt(pullRequest);

      return live && { basedOn: live.fingerprint, proposing: live.fingerprint };
    }

    const search = searchId && (await this.searches.find(searchId));
    const { candidate, seed } = search
      ? await this.candidatesOf(search, candidateId)
      : {};

    return candidate && seed
      ? { basedOn: seed.fingerprint, proposing: candidate.fingerprint }
      : null;
  }

  // Its claims on the live config are what it proposes, and the live config itself once that has them. Where the station takes no such judge any more, only what it was based on is known.
  private async changeOfJudge(
    pullRequest: ConfigPullRequest,
    proposalId: JudgeProposalId,
  ): Promise<ProposedConfigs | null> {
    const proposal = await this.proposals.find(proposalId);

    if (!proposal) {
      return null;
    }

    const live = await this.liveAt(pullRequest);
    const validated =
      live && (await this.judgedBy(pullRequest, proposal, live)).validated;

    return {
      basedOn: proposal.fingerprint,
      proposing: validated?.ok ? validated.fingerprint : proposal.fingerprint,
    };
  }

  private liveAt({ station }: ConfigPullRequest): Promise<LiveConfig | null> {
    return this.stationConfigs.live(station.lineId, station.stationId);
  }

  private async judgedBy(
    { station }: ConfigPullRequest,
    proposal: JudgeProposal,
    live: LiveConfig,
  ) {
    const candidate = withClaims(
      live.block,
      proposal.proposedClaims,
      proposal.proposedMustHold,
    );

    return {
      candidate,
      validated: await this.stationConfigs.validate(
        station.lineId,
        station.stationId,
        candidate.value,
      ),
    };
  }

  private async onHost(
    pullRequest: ConfigPullRequest,
    repository: Repository,
    committed: Committed,
    {
      title,
      body,
      edited: { files, leftFiles },
      ...commit
    }: Omit<ConfigCommit, 'branch' | 'replacing' | 'mark' | 'files'> &
      Omit<ConfigPullRequestOpening, 'branch'> & {
        readonly edited: Pick<
          Extract<StationSourceEdited, { ok: true }>,
          'files' | 'leftFiles'
        >;
      },
  ): Promise<OpenedConfigPullRequest> {
    const { branch, workspaceId } = pullRequest;

    // Kept before the branch moves, so that a server whose claim another took over moves nothing.
    await this.configs.committed(
      workspaceId,
      repository,
      {
        ...commit,
        files,
        branch,
        replacing: pullRequest.lastCommit,
        mark: configCommitMark(pullRequest.id),
      },
      (sha) => committed(sha, leftFiles),
    );

    if (
      !pullRequest.isStillClaimed(await this.pullRequests.find(pullRequest.id))
    ) {
      throw new ConfigPullRequestVersionConflictError(pullRequest.id.value);
    }

    return this.configs.opened(workspaceId, repository, {
      branch,
      title,
      body,
    });
  }

  private async written(
    pullRequest: ConfigPullRequest,
    edit: {
      readonly repository: Repository;
      readonly path: string;
      readonly teamKey: string;
      readonly lineKey: string;
      readonly stationKey: string;
      readonly seed: StationBlock;
      readonly candidate: StationBlock;
    },
  ): Promise<
    | {
        readonly file: ConfigFile;
        readonly edited: Extract<StationSourceEdited, { ok: true }>;
      }
    | Extract<Opened, { reason: unknown }>
  > {
    const { repository, path } = edit;
    const file = await this.configs.fileAt(
      pullRequest.workspaceId,
      repository,
      path,
    );

    if (!file) {
      return {
        reason: ConfigPullRequestReason.of({
          code: 'file-missing',
          message: `File ${path} not found on the default branch of ${repository.value}.`,
        }),
        gone: false,
      };
    }

    const around = await this.around(pullRequest, repository, file);
    const edited = await this.editor.edited({
      file: { path, content: file.content },
      teamId: pullRequest.teamId.value,
      teamKey: edit.teamKey,
      lineKey: edit.lineKey,
      stationKey: edit.stationKey,
      seed: edit.seed,
      candidate: edit.candidate,
      madeFiles: await this.pullRequests.madeFilesAt(
        pullRequest.station.stationId,
        repository,
      ),
      ...around,
    });

    return edited.ok
      ? { file, edited }
      : { reason: edited.reason, gone: false };
  }

  // The seed of the pick's search written back over the pick, while the pick is still what the station runs.
  private async openingRevert(
    pullRequest: ConfigPullRequest,
    revertsId: ConfigPullRequestId,
    { repository, path }: ConfigSourceOf,
    committed: Committed,
  ): Promise<Opened> {
    const pick = await this.pullRequests.find(revertsId);
    const [search, station, teamKey] = await Promise.all([
      pick?.searchId ? this.searches.find(pick.searchId) : null,
      this.lines.station(
        pullRequest.station.lineId,
        pullRequest.station.stationId,
      ),
      this.people.teamKey(pullRequest.teamId),
    ]);

    const picked = pick?.candidateId ?? null;
    const reverted = pick?.url ?? null;

    if (
      !pick ||
      !picked ||
      !reverted ||
      !search ||
      !station ||
      !nonEmpty(teamKey)
    ) {
      return goneAs(
        'block-not-found',
        'The reverted change or its station is gone.',
      );
    }
    if (!pick.revertable) {
      return goneAs(
        'live-changed',
        'The reverted change is not live at the station.',
      );
    }

    const { candidate, seed } = await this.candidatesOf(search, picked);

    if (!candidate || !seed) {
      return goneAs(
        'block-not-found',
        'The reverted candidate or the seed of its search no longer exists.',
      );
    }

    const written = await this.written(pullRequest, {
      repository,
      path,
      teamKey,
      lineKey: station.lineKey,
      stationKey: station.key,
      seed: candidate.block,
      candidate: seed.block,
    });

    if ('reason' in written) {
      return written;
    }

    const title = ConfigRevertBody.titleOf(
      pick.candidateName.value,
      station.key,
    );

    const opened = await this.onHost(pullRequest, repository, committed, {
      base: written.file.commit,
      message: `${title}\n\nProposed by Spotlight after ${reverted.value} made the ${station.key} station worse.`,
      edited: written.edited,
      title,
      body: withSourceCautions(
        ConfigRevertBody.of(reverted.value, station.key),
        {
          teamKey,
          lineKey: station.lineKey,
          cautions: written.edited.cautions,
          leftFiles: written.edited.leftFiles,
          movedComments: written.edited.movedComments,
          isRevert: true,
        },
      ),
    });

    return {
      opened: hostedAs(opened, candidate.fingerprint, seed.fingerprint),
      canaryRoute: null,
    };
  }

  // A written ceiling raised from what the live config writes now; once that reaches the raise, there is nothing to propose.
  private async openingCeiling(
    pullRequest: ConfigPullRequest,
    asked: CeilingRaise,
    { repository, path }: ConfigSourceOf,
    committed: Committed,
  ): Promise<Opened> {
    const [station, teamKey, live] = await Promise.all([
      this.lines.station(
        pullRequest.station.lineId,
        pullRequest.station.stationId,
      ),
      this.people.teamKey(pullRequest.teamId),
      this.liveAt(pullRequest),
    ]);

    if (!station || !nonEmpty(teamKey) || !live) {
      return goneAs('block-not-found', 'The station is gone from its line.');
    }

    const raise = asked.under(live);

    if (!raise) {
      return goneAs(
        'live-changed',
        'The live ceiling already pays for the start.',
      );
    }

    const file = await this.configs.fileAt(
      pullRequest.workspaceId,
      repository,
      path,
    );

    if (!file) {
      return {
        reason: ConfigPullRequestReason.of({
          code: 'file-missing',
          message: `File ${path} not found on the default branch of ${repository.value}.`,
        }),
        gone: false,
      };
    }

    const around = await this.around(pullRequest, repository, file);
    const edited = await this.editor.raised({
      file: { path, content: file.content },
      teamId: pullRequest.teamId.value,
      teamKey,
      lineKey: station.lineKey,
      stationKey: raise.onStation ? station.key : null,
      raise,
      ...around,
    });

    if (!edited.ok) {
      return { reason: edited.reason, gone: false };
    }

    const title = CeilingRaiseBody.titleOf(raise, station.lineKey, station.key);

    const opened = await this.onHost(pullRequest, repository, committed, {
      base: file.commit,
      message: `${title}\n\nProposed by Spotlight after a start at the ${station.key} station was refused.`,
      edited,
      title,
      body: withSourceCautions(
        CeilingRaiseBody.of(raise, station.lineKey, station.key),
        {
          teamKey,
          lineKey: station.lineKey,
          cautions: edited.cautions,
          leftFiles: edited.leftFiles,
          movedComments: edited.movedComments,
        },
      ),
    });

    return {
      opened: hostedAs(opened, live.fingerprint, live.fingerprint),
      canaryRoute: null,
    };
  }

  // The station's judge with the proposal's claims, on the live config it was proved against.
  private async openingJudge(
    pullRequest: ConfigPullRequest,
    proposalId: JudgeProposalId,
    { repository, path }: ConfigSourceOf,
    committed: Committed,
  ): Promise<Opened> {
    const [proposal, station, teamKey] = await Promise.all([
      this.proposals.find(proposalId),
      this.lines.station(
        pullRequest.station.lineId,
        pullRequest.station.stationId,
      ),
      this.people.teamKey(pullRequest.teamId),
    ]);

    // A person's draft has no reading after it; a proof always has one.
    if (
      !proposal ||
      (!proposal.after && !proposal.isDraft) ||
      !station ||
      !nonEmpty(teamKey)
    ) {
      return goneAs(
        'block-not-found',
        'The judge proposal or its station is gone.',
      );
    }

    const live = await this.liveAt(pullRequest);

    if (!live || !proposal.isFor(live)) {
      return { liveMovedOn: true };
    }

    const { candidate, validated } = await this.judgedBy(
      pullRequest,
      proposal,
      live,
    );

    if (!validated?.ok) {
      return goneAs(
        'edit-failed',
        'The station does not take the proposed claims as its judge.',
      );
    }

    const written = await this.written(pullRequest, {
      repository,
      path,
      teamKey,
      lineKey: station.lineKey,
      stationKey: station.key,
      seed: live.block,
      candidate,
    });

    if ('reason' in written) {
      return written;
    }

    const spent = (await this.proposalSpends.ofProposals([proposal.id])).reduce(
      (sum, each) => sum + each.spent.amount,
      0,
    );
    const title = JudgeProposalBody.titleOf({ stationKey: station.key });
    const { after } = proposal;

    const body = after
      ? JudgeProposalBody.of({
          stationKey: station.key,
          lineKey: station.lineKey,
          added: proposal.takenAdded,
          removed: proposal.takenRemoved,
          kept: proposal.kept,
          hardened: proposal.takenHardened,
          tightened: proposal.takenTightened,
          effects: proposal.effects,
          before: proposal.before,
          after,
          agreement:
            proposal.takenTightened.length > 0 ? proposal.agreement : null,
          standard: this.calibrations.standard,
          marked:
            proposal.takenAdded.length + proposal.takenTightened.length > 0
              ? proposal.marks.filter((each) => each.state === 'marked').length
              : 0,
          spent:
            spent > 0
              ? `${spent.toFixed(2)} ${proposal.estimate.currency}`
              : null,
        })
      : JudgeDraftBody.of({
          stationKey: station.key,
          lineKey: station.lineKey,
          added: proposal.takenAdded,
          loosened: proposal.takenLoosened,
          before: proposal.before,
        });
    const opened = await this.onHost(pullRequest, repository, committed, {
      base: written.file.commit,
      message: `${title}\n\n${
        after
          ? `Proposed by Spotlight from what people send the ${station.key} station's work back for.`
          : `Drafted by Spotlight from its last calibration of the ${station.key} station.`
      }`,
      edited: written.edited,
      title,
      body: withSourceCautions(body, {
        teamKey,
        lineKey: station.lineKey,
        cautions: written.edited.cautions,
        leftFiles: written.edited.leftFiles,
        movedComments: written.edited.movedComments,
      }),
    });

    return {
      opened: hostedAs(opened, proposal.fingerprint, validated.fingerprint),
      canaryRoute: null,
    };
  }

  private async factsOf(
    pullRequest: ConfigPullRequest,
    search: Search,
    candidate: Candidate,
    lineKey: string,
    stationKey: string,
    edited: Pick<
      Extract<StationSourceEdited, { ok: true }>,
      'unchecked' | 'drifted'
    >,
  ): Promise<Omit<ConfigPullRequestFacts, 'forCanary'>> {
    const replays = await this.replays.ofSearch(search.id);
    const live = await this.healths.standardAt(search.station);
    const set = await this.sets.find(search.setId);
    const found = await this.findings.findingsOf(search);
    const outcomes = replays.map((each) => each.outcome());
    const scores = scoresOf(
      search,
      outcomes,
      live.minGain,
      changesAmong([candidate]),
    );
    const picked = scores.candidates.find((each) =>
      each.candidateId.equals(candidate.id),
    );
    const costs = costsPerRunOf(scores, candidate.id);
    const replayOf = (id: ReplayId | null | undefined): Replay | null =>
      (id && replays.find((each) => each.id.equals(id))) || null;
    const regressions = picked?.regressions ?? NO_REGRESSIONS;
    const seedReplay = replayOf(scores.seed.replayId);
    const tasks = await this.tasksOf(
      search,
      seedReplay,
      replayOf(picked?.replayId),
      replayOf(picked?.heldOutReplayId),
    );
    const health = set ? await this.healths.ofSet(set, live) : null;
    const discordance = set
      ? await this.calibrations.measuredDiscordanceOn(set)
      : null;
    const caveat = await this.calibrations.caveatAt(search.setId, search.aim);

    return {
      objective: search.objective,
      stationKey,
      lineKey,
      candidateName: pullRequest.candidateName.value,
      hypothesis: candidate.search?.hypothesis.value ?? null,
      unchecked: edited.unchecked,
      drifted: edited.drifted,
      changes: candidate.changedFrom.changes,
      candidate: {
        searchScore: picked?.searchScore ?? null,
        searchInterval: picked?.searchInterval ?? null,
        heldOutScore: picked?.heldOutScore ?? null,
        heldOutInterval: picked?.heldOutInterval ?? null,
        costPerRun: costs.candidate,
      },
      seed: {
        searchScore: scores.seed.searchScore,
        searchInterval: scores.seed.searchInterval,
        heldOutScore: scores.seed.heldOutScore,
        heldOutInterval: scores.seed.heldOutInterval,
        costPerRun: costs.live,
      },
      gains: {
        searched: picked?.searchedGain ?? null,
        heldOut: picked?.heldOutGain ?? null,
      },
      pairs: {
        searched: picked?.searchedPairs ?? null,
        heldOut: picked?.heldOutPairs ?? null,
      },
      // A pattern search flags overfit on its signal, in the proof.
      overfit:
        search.objective === 'pattern'
          ? null
          : overfitOf(
              picked?.searchedGain ?? null,
              picked?.heldOutGain ?? null,
            ),
      heldOutPending: heldOutPendingFor(scores, candidate.id, outcomes),
      currency: search.budget.ceiling.currency,
      searchedTasks: search.split.searchedTasks,
      heldOutTasks: search.split.heldOutTasks,
      regressions,
      ...regressionLimitOf(
        regressions,
        appliedLimitOf(
          proofFor(search.pick?.proofs, candidate.id),
          live.threshold,
        ),
      ),
      tasks,
      search: {
        trigger: search.startedBySpotlight
          ? 'pattern'
          : search.trigger === 'request' && search.aim !== null
            ? 'pattern-request'
            : search.trigger,
        iterations: search.iterations.length,
        reflections: search.iterations.filter((each) => each.reflects).length,
        maxIterations: search.budget.iterations,
        perIteration: search.budget.perIteration,
        spent: search.spentWithJudging.amount,
        spentBeyondCeiling: search.spentBeyondCeiling.amount,
        ceiling: search.budget.ceiling.amount,
        agent: search.agent && {
          harness: search.agent.harness,
          model: search.agent.model,
          effort: search.agent.effort,
        },
        setRuns: set?.entries.length ?? 0,
        refreshedAt: set?.refreshedAt ?? null,
        spread: health?.noise?.spread ?? null,
        discordance,
        caveat: caveat && calibrationCaveatText(caveat),
        minGain: live.minGain,
      },
      found,
      ladder: search.ladderRungs,
      checks: {
        hiding: candidate.search?.hiding ?? [],
        observability: picked?.observability ?? null,
      },
      proof: proofFor(search.pick?.proofs, candidate.id),
    };
  }

  private async tasksOf(
    search: Search,
    seed: Replay | null,
    searched: Replay | null,
    heldOut: Replay | null,
  ): Promise<ConfigPullRequestFacts['tasks']> {
    const titles = new Map(
      (
        await this.trialableRuns.runSummaries(search.workspaceId, [
          ...search.split.searchedRuns,
          ...search.split.heldOutRuns,
        ])
      ).map((each) => [each.runId.value, each.title] as const),
    );
    const rowsOf = (replay: Replay | null, runs: readonly RunId[]) =>
      replay
        ? taskRowsOf(
            taskComparisons(replay.outcome(), seed?.outcome() ?? null, runs),
            titles,
          )
        : [];

    return {
      searched: rowsOf(searched, search.split.searchedRuns),
      heldOut: rowsOf(heldOut, search.split.heldOutRuns),
    };
  }
}
