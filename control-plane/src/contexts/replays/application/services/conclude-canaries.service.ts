import type { CanaryNoticesPort } from '@replays/application/ports/canary-notices.port';
import type { CanaryStationsPort } from '@replays/application/ports/canary-stations.port';
import type { ConfigRepositoryPort } from '@replays/application/ports/config-repository.port';
import type { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
import {
  type PullRequestStanding,
  standingOf,
  UNKNOWN_STANDING,
} from '@replays/application/services/pull-request-standing';
import type { StartCanary } from '@replays/application/services/start-canary.service';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import type {
  ConfigPullRequest,
  LiveStanding,
} from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import type { CanaryStarted } from '@replays/domain/events/canary-started.event';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { daysToShowDropOf } from '@replays/domain/services/canary-horizon';
import type { GuardReading } from '@replays/domain/services/canary-reading';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const GUARD_WORDS: Readonly<Record<GuardReading['guard'], string>> = {
  'sent-back-or-held': 'sent back, held or failed',
  'check-failed': 'failed its checks',
  pattern: 'showed the pattern',
};

const percent = (count: number, of: number): string =>
  of === 0 ? 'none' : `${Math.round((100 * count) / of)}% of ${of}`;

const DAY_MS = 24 * 60 * 60_000;

const marginOf = (canary: Canary, guard: GuardReading['guard']): string =>
  canary.plan.aim === 'pattern' && guard !== 'pattern'
    ? `margin ${canary.plan.margin}, ${canary.plan.harmMargin.toFixed(2)} at medium confidence`
    : `margin ${canary.plan.margin}`;

const pointsOf = (canary: Canary): string[] => {
  const reading = canary.reading;

  if (!reading) {
    return ['No run settled on either arm.'];
  }

  return [
    `Runs settled: ${reading.variant.settled} on the new config, ${reading.live.settled} on live.`,
    ...reading.guards.map(
      (each) =>
        `${GUARD_WORDS[each.guard]}: ${percent(each.variant.count, each.variant.of)} on the new config, ${percent(each.live.count, each.live.of)} on live (${marginOf(canary, each.guard)}).`,
    ),
    `Extra spend on the new config: ${reading.extraCost.toFixed(2)} ${canary.plan.currency} of the ${canary.plan.ceiling} ${canary.plan.currency} ceiling.`,
  ];
};

// What the pattern did on each arm, and how long a canary at this volume would need to show that drop.
const patternUnclearPoints = (canary: Canary): string[] => {
  const pattern = canary.reading?.guards.find(
    (each) => each.guard === 'pattern',
  );

  if (!pattern) {
    return [];
  }

  const days =
    Math.max(
      canary.plan.endsAt.getTime() - canary.startedAt.getTime(),
      DAY_MS,
    ) / DAY_MS;
  const needed = daysToShowDropOf(pattern, {
    share: canary.plan.share,
    alpha: canary.plan.alpha,
    runsPerDay: (pattern.live.of + pattern.variant.of) / days,
  });

  return [
    `The pattern showed on ${percent(pattern.variant.count, pattern.variant.of)} of the new config's runs and ${percent(pattern.live.count, pattern.live.of)} of live's.`,
    needed === null
      ? 'It did not go down at all, or a canary at this volume would need over a year to show it: a longer canary will not settle it.'
      : `A canary of about ${needed} days at this station's volume would show a drop that size. Start one with that many days if the line's window allows it (approving the pull request again runs the line's whole window), or merge or close the pull request.`,
    'Spotlight rejects a config only on clear harm, which this canary did not show, so the station may still take it.',
  ];
};

const LOOKS = 3;

// Where the live config went since the canary was compared with it, as its pull request sees it. For it, Spotlight closed the pull request, or gave up closing it, so that it is still open on GitHub.
type LiveMove = LiveStanding | 'closed' | 'close-failed';

const LIVE_CHANGED =
  "The canary passed, but the station's live config changed since";

const movedHeadline = (move: LiveMove, merges: boolean): string => {
  switch (move) {
    case 'pending':
      return merges
        ? `${LIVE_CHANGED}, so Spotlight did not merge the config pull request: merge or close it`
        : `${LIVE_CHANGED}: merge or close the config pull request`;
    case 'live':
      return 'The canary passed, and the station already runs this change: close the config pull request';
    case 'stale':
      return `${LIVE_CHANGED}, so Spotlight closes the config pull request`;
    case 'closed':
      return `${LIVE_CHANGED}, so Spotlight closed the config pull request`;
    case 'close-failed':
      return `${LIVE_CHANGED}, and Spotlight could not close the config pull request: close it`;
  }
};

const STOPPED = "The canary stopped because the station's live config changed";

// Null once the live config is again the one the canary was compared with.
const stoppedHeadline = (move: LiveMove | null): string => {
  switch (move) {
    case null:
      return `${STOPPED}, and it has changed back since: the pull request is yours to merge or close`;
    case 'pending':
      return `${STOPPED}: merge or close the pull request`;
    case 'live':
      return 'The canary stopped because the station already runs this change: close the pull request';
    case 'stale':
      return `${STOPPED}, so Spotlight closes the pull request`;
    case 'closed':
      return `${STOPPED}, so Spotlight closed the pull request`;
    case 'close-failed':
      return `${STOPPED}, and Spotlight could not close the pull request: close it`;
  }
};

// For a pull request that is not open: the live change was heard of first, and Spotlight closes it already, closed it or gave up.
const closedForLive = (pullRequest: ConfigPullRequest): LiveMove | null => {
  if (pullRequest.closedBecause !== 'stale') {
    return null;
  }

  if (pullRequest.current === 'closing') {
    return 'stale';
  }

  return pullRequest.closeFailure ? 'close-failed' : 'closed';
};

const movedPoints = (move: LiveMove): readonly string[] =>
  move === 'pending'
    ? [
        'The canary compared the new config with the live config from before that change. The change is in settings this pull request leaves alone, and merging keeps them. Merge it if the result still holds for you; close it if not.',
      ]
    : [];

const mediumPoints = (canary: Canary): readonly string[] =>
  canary.confidence === 'medium'
    ? [
        `Its quality guards were bounded within ${canary.plan.harmMargin.toFixed(2)} of live, not the strict ${canary.plan.margin}, so Spotlight does not merge it by itself.`,
      ]
    : [];

const NEWER_COMMIT =
  'The pull request has a newer commit that the canary did not run: merge it only if you trust that commit.';

export interface ApprovedReview {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
  readonly login: string | null;
  readonly byBot: boolean;
  // The reviewer is outside the repository's people: anyone may review a public repository.
  readonly outside: boolean;
}

// What follows from a canary: its variant stops, and its pull request is suggested, merged or closed.
export class ConcludeCanaries {
  constructor(
    private readonly canaries: CanaryRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly stations: CanaryStationsPort,
    private readonly configs: ConfigRepositoryPort,
    private readonly notices: CanaryNoticesPort,
    private readonly starting: StartCanary,
    private readonly following: Pick<
      FollowConfigPullRequests,
      'liveComparison' | 'check'
    >,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // Says when the station's volume should let it decide.
  async started(event: CanaryStarted): Promise<void> {
    const canary = await this.canaries.find(event.canaryId);
    const pullRequest = await this.pullRequests.find(event.pullRequestId);

    if (!canary?.isRunning) {
      return;
    }

    const { plan } = canary;
    const days = Math.round(
      (plan.decidableBy.getTime() - canary.startedAt.getTime()) / DAY_MS,
    );

    await this.notices.notify({
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      lineId: event.lineId,
      stationId: event.stationId,
      canaryId: event.canaryId,
      on: 'start',
      headline: `A canary runs the new config on ${Math.round(plan.share * 100)}% of the station's tasks: decidable in about ${days} days at this station's volume`,
      points:
        plan.aim === 'pattern'
          ? [
              `It passes once the pattern goes down and no quality guard is worse than live by more than ${plan.harmMargin.toFixed(2)}; it fails early on clear harm.`,
              'If the pattern has not clearly gone down when its window ends, the pull request stays open with how long a canary would need to tell.',
            ]
          : [
              `Without the pattern's own signal, it passes only once every guard is surely within ${plan.margin} of live.`,
            ],
      pullRequest: pullRequest?.url?.value ?? null,
    });
  }

  async ended(event: CanaryEnded): Promise<void> {
    await this.stations.close(event.stationId, event.canaryId);

    const canary = await this.canaries.find(event.canaryId);
    const loaded = await this.pullRequests.find(event.pullRequestId);

    if (!canary || !loaded) {
      return;
    }

    const url = loaded.url?.value ?? null;
    const notify = (headline: string, more: readonly string[] = []) =>
      this.notices.notify({
        workspaceId: event.workspaceId,
        teamId: event.teamId,
        lineId: event.lineId,
        stationId: event.stationId,
        canaryId: event.canaryId,
        on: 'end',
        headline,
        points: [...pointsOf(canary), ...more],
        pullRequest: url,
      });

    switch (event.state) {
      case 'passed': {
        const merges =
          canary.plan.onPass === 'merge' && canary.confidence !== 'medium';
        const look = await this.look(canary, loaded);
        // GitHub can have it closed before Spotlight hears of it.
        const settled = look.state === 'merged' || look.state === 'closed';
        // Checked last before the merge, and before any advice to merge: the pass is worth what the live config it was compared with still is. One that cannot be read fails, and the event is delivered again.
        const { move, pullRequest } = settled
          ? { move: null, pullRequest: loaded }
          : await this.liveMove(canary, loaded);
        const open = pullRequest.current === 'opened' && !settled;
        const newer = open && look.newest === 'other' ? [NEWER_COMMIT] : [];

        if (move) {
          await notify(movedHeadline(move, merges), [
            ...movedPoints(move),
            ...(move === 'pending' ? newer : []),
            ...mediumPoints(canary),
          ]);
          return;
        }

        const tries = merges && open && look.state === 'open';
        const { state, newest } = tries
          ? await this.merged(canary, pullRequest)
          : look;

        if (state === 'merged' && newest === 'other') {
          await notify(
            'The canary passed, but its config pull request was merged with a commit the canary did not run',
            [
              'Somebody pushed to it before it merged. Look at what that commit changes: nothing compared it with live.',
              ...mediumPoints(canary),
            ],
          );
          return;
        }

        if (canary.confidence === 'medium') {
          await notify(
            open
              ? 'The canary passed at medium confidence: the pattern went down, so consider merging the config pull request'
              : 'The canary passed at medium confidence',
            [...mediumPoints(canary), ...newer],
          );
          return;
        }

        if (merges && state === 'merged' && newest === 'known') {
          await notify(
            'The canary passed and Spotlight merged the config pull request',
          );
          return;
        }

        if (tries && state === 'unknown') {
          await notify(
            'The canary passed, but Spotlight could not tell whether GitHub merged the config pull request: look there first',
            [
              'GitHub answered neither the merge nor the question what became of it. If the pull request is still open, merge or close it by hand.',
            ],
          );
          return;
        }

        const left = open && state !== 'merged' && state !== 'closed';

        // The first look got no answer, so nothing was asked to merge.
        if (merges && left && !tries) {
          await notify(
            'The canary passed, but Spotlight could not ask GitHub, so it did not try to merge the config pull request: look there first',
            [
              'If the pull request is still open, merge or close it by hand. If it has a newer commit than the one the canary ran, merge it only if you trust that commit.',
            ],
          );
          return;
        }

        if (merges && left) {
          await notify(
            'The canary passed, but Spotlight could not merge the config pull request',
            [
              'GitHub refused the merge, or the pull request moved on from the commit the canary ran. A newer commit did not run in the canary: merge it by hand only if you trust it, or start a new canary.',
            ],
          );
          return;
        }

        await notify(
          left
            ? 'The canary passed: merge the config pull request'
            : 'The canary passed',
          left ? newer : [],
        );
        return;
      }
      case 'failed': {
        const closing = await this.closeAfterCanary(event.pullRequestId);
        const why =
          event.because === 'costlier'
            ? 'the new config cost more than its ceiling allows'
            : 'the new config did worse than live';

        await notify(
          closing
            ? `The canary failed: ${why}, so Spotlight closes its pull request`
            : `The canary failed: ${why}`,
          closing
            ? [
                'The station will not try this config again against the same live config.',
              ]
            : [],
        );
        return;
      }
      case 'inconclusive': {
        const open = loaded.current === 'opened';

        await (event.because === 'pattern-unclear'
          ? notify(
              open
                ? 'The canary ended before the pattern clearly went down: the pull request stays open for you to run a longer canary, merge or close'
                : 'The canary ended before the pattern clearly went down',
              patternUnclearPoints(canary),
            )
          : notify(
              'The canary ended without a clear answer: the pull request is yours to merge or close',
            ));
        return;
      }
      case 'stopped': {
        // A canary only runs on the live config it was proved on, and a pull request a live change kept open runs none again (R11-P2-95).
        if (event.because !== 'live-changed') {
          return;
        }

        const { move, pullRequest } = await this.liveMove(canary, loaded);

        if (move || pullRequest.current === 'opened') {
          await notify(stoppedHeadline(move));
        }
        return;
      }
    }
  }

  async ofTeam(teamId: TeamId): Promise<void> {
    for (const canary of await this.canaries.ofTeam(teamId, null)) {
      if (canary.isRunning) {
        await this.stations.close(canary.station.stationId, canary.id);
      }
      await this.canaries.save(canary.delete());
    }
  }

  // A pull request that merged or closed takes its canary with it.
  async pullRequestMerged(pullRequestId: ConfigPullRequestId): Promise<void> {
    for (const canary of await this.canaries.ofPullRequest(pullRequestId)) {
      if (canary.isRunning) {
        await this.canaries.save(
          canary.stop('pull-request-merged', this.clock.now()),
        );
      }
    }
  }

  async pullRequestClosed(
    pullRequestId: ConfigPullRequestId,
    closedAt: Date,
  ): Promise<void> {
    const canaries = await this.canaries.ofPullRequest(pullRequestId);

    if (!canaries.some((each) => each.isRunning)) {
      return;
    }

    // Read after its canaries, so that one started once it was open again is never judged by the pull request as it was before.
    const pullRequest = await this.pullRequests.find(pullRequestId);

    for (const canary of canaries) {
      const next = canary.pullRequestClosed(
        closedAt,
        pullRequest?.current === 'opened',
        this.clock.now(),
      );

      if (next !== canary) {
        await this.canaries.save(next);
      }
    }
  }

  // A person approving a search's config pull request on GitHub approves its canary.
  async reviewApproved(review: ApprovedReview): Promise<void> {
    const { number, repository } = review.pullRequest;

    if (
      review.byBot ||
      review.outside ||
      number === null ||
      repository === null
    ) {
      return;
    }

    const pullRequest = await this.pullRequests.fromHost(review.workspaceId, {
      hostId: null,
      repository: repository.value,
      number,
    });

    if (pullRequest?.current !== 'opened') {
      return;
    }

    const started = await this.starting.start(pullRequest.id, {
      by: 'review',
      login: review.login ?? 'a reviewer',
    });

    if (started.outcome === 'refused') {
      this.logger.info(
        {
          pullRequestId: pullRequest.id.value,
          reason: started.reason,
          detail: started.detail,
        },
        'An approved config pull request runs no canary',
      );
    }
  }

  // Where GitHub has the pull request, and whether it has a commit the canary did not run.
  private async look(
    canary: Canary,
    pullRequest: ConfigPullRequest,
  ): Promise<PullRequestStanding> {
    const at = pullRequest.hostPullRequest;

    return at
      ? standingOf(
          this.configs,
          this.logger,
          pullRequest.workspaceId,
          at,
          canary.commit,
        )
      : UNKNOWN_STANDING;
  }

  // The move is null while its station runs the config the canary was compared with, and for a pull request that is not open for another reason. With it, the pull request as it is by then.
  private async liveMove(
    canary: Canary,
    loaded: ConfigPullRequest,
  ): Promise<{
    readonly move: LiveMove | null;
    readonly pullRequest: ConfigPullRequest;
  }> {
    let pullRequest = loaded;

    for (let look = 1; look <= LOOKS; look++) {
      if (pullRequest.current !== 'opened') {
        return { move: closedForLive(pullRequest), pullRequest };
      }

      const live = await this.following.liveComparison(pullRequest);

      if (canary.comparesWith(live?.fingerprint ?? null)) {
        return { move: null, pullRequest };
      }

      const move = pullRequest.standingAgainst(live);

      if (move !== 'stale' || (await this.following.check(pullRequest.id))) {
        return { move, pullRequest };
      }

      // Nothing closes it: the live config changed again, or somebody merged or closed it, so what to say is decided again.
      pullRequest =
        (await this.pullRequests.find(pullRequest.id)) ?? pullRequest;
    }

    throw new Error(
      `The live config of config pull request ${loaded.id.value} changes too fast to say what follows from its canary.`,
    );
  }

  // Only the commit the canary ran merges: a push after the approval stops it.
  private async merged(
    canary: Canary,
    pullRequest: ConfigPullRequest,
  ): Promise<PullRequestStanding> {
    const at = pullRequest.hostPullRequest;

    if (!at || canary.commit === null) {
      return { state: 'open', newest: 'unknown' };
    }

    try {
      await this.configs.merged(pullRequest.workspaceId, at, canary.commit);
      return { state: 'merged', newest: 'known' };
    } catch (error) {
      this.logger.warn(
        { err: error, pullRequestId: pullRequest.id.value },
        'A config pull request whose canary passed could not be merged',
      );

      return this.look(canary, pullRequest);
    }
  }

  // True when Spotlight closes it now or already did; false when it was no longer open.
  private closeAfterCanary(id: ConfigPullRequestId): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      const pullRequest = await this.pullRequests.find(id);
      const closing = pullRequest?.closeAfterCanary(this.clock.now());

      if (pullRequest && closing && closing !== pullRequest) {
        await this.pullRequests.save(closing);
      }

      return closing?.closedBecause === 'canary-failed';
    });
  }
}
