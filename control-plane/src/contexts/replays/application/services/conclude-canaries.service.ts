import type { CanaryNoticesPort } from '@replays/application/ports/canary-notices.port';
import type { CanaryStationsPort } from '@replays/application/ports/canary-stations.port';
import type { ConfigRepositoryPort } from '@replays/application/ports/config-repository.port';
import type { StartCanary } from '@replays/application/services/start-canary.service';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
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
    const pullRequest = await this.pullRequests.find(event.pullRequestId);

    if (!canary || !pullRequest) {
      return;
    }

    const url = pullRequest.url?.value ?? null;
    const open = pullRequest.current === 'opened';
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
        if (canary.confidence === 'medium') {
          await notify(
            open
              ? 'The canary passed at medium confidence: the pattern went down, so consider merging the config pull request'
              : 'The canary passed at medium confidence',
            [
              `Its quality guards were bounded within ${canary.plan.harmMargin.toFixed(2)} of live, not the strict ${canary.plan.margin}, so Spotlight does not merge it by itself.`,
            ],
          );
          return;
        }

        const merge = await this.merged(canary);

        if (merge === 'refused') {
          await notify(
            'The canary passed, but Spotlight could not merge the config pull request',
            [
              'GitHub refused the merge, or the pull request moved on from the commit the canary ran. A newer commit did not run in the canary: merge it by hand only if you trust it, or start a new canary.',
            ],
          );
          return;
        }

        await notify(
          merge === 'merged'
            ? 'The canary passed and Spotlight merged the config pull request'
            : open
              ? 'The canary passed: merge the config pull request'
              : 'The canary passed',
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
      case 'inconclusive':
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
      case 'stopped':
        // A canary only runs on the live config it was proved on, and a pull request a live change kept open runs none again (R11-P2-95).
        if (event.because === 'live-changed' && open) {
          await notify(
            "The canary stopped because the station's live config changed: merge or close the pull request",
          );
        }
        return;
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
  async pullRequestEnded(
    pullRequestId: ConfigPullRequestId,
    merged: boolean,
  ): Promise<void> {
    for (const canary of await this.canaries.ofPullRequest(pullRequestId)) {
      if (canary.isRunning) {
        await this.canaries.save(
          canary.stop(
            merged ? 'pull-request-merged' : 'pull-request-closed',
            this.clock.now(),
          ),
        );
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

  // Whether Spotlight merged it after the canary passed: not asked to, merged, or refused, for one whose head moved on or that GitHub would not merge.
  private async merged(
    canary: Canary,
  ): Promise<'not-asked' | 'merged' | 'refused'> {
    if (canary.plan.onPass !== 'merge') {
      return 'not-asked';
    }

    const pullRequest = await this.pullRequests.find(canary.pullRequestId);
    const at = pullRequest?.hostPullRequest;
    const head = canary.commit;

    if (!pullRequest || !at || head === null) {
      return 'refused';
    }

    try {
      const status = await this.configs.statusOf(pullRequest.workspaceId, at);

      if (status.state === 'merged') {
        return 'merged';
      }
      if (status.state !== 'open' || pullRequest.current !== 'opened') {
        return 'not-asked';
      }

      // Only the commit the canary ran merges: a push after the approval stops it.
      await this.configs.merged(pullRequest.workspaceId, at, head);
      return 'merged';
    } catch (error) {
      this.logger.warn(
        { err: error, pullRequestId: pullRequest.id.value },
        'A config pull request whose canary passed could not be merged',
      );
      return 'refused';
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
