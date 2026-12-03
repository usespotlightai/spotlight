import type { CanaryStationsPort } from '@replays/application/ports/canary-stations.port';
import type { LinesPort } from '@replays/application/ports/lines.port';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import {
  Canary,
  type CanaryApproval,
} from '@replays/domain/aggregates/canary.aggregate';
import { CanaryRunningError } from '@replays/domain/exceptions/canary-running.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

// The canary is judged at this error rate across all its guards.
const CANARY_ALPHA = 0.05;

const DEFAULT_CEILING = { amount: 10, currency: 'USD' } as const;

const CANARY_REFUSALS = [
  'pull-request-not-open',
  'canary-off',
  'live-changed',
  'station-has-canary',
  'candidate-gone',
  'variant-refused',
] as const;

type CanaryRefusal = (typeof CANARY_REFUSALS)[number];

export type CanaryStart =
  | { readonly outcome: 'started'; readonly canary: Canary }
  | {
      readonly outcome: 'refused';
      readonly reason: CanaryRefusal;
      readonly detail: string | null;
    };

const refused = (
  reason: CanaryRefusal,
  detail: string | null = null,
): CanaryStart => ({ outcome: 'refused', reason, detail });

// Runs an approved config pull request's config on a share of its station's live tasks, before it merges.
export class StartCanary {
  constructor(
    private readonly canaries: CanaryRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly candidates: CandidateRepository,
    private readonly configs: StationConfigs,
    private readonly lines: LinesPort,
    private readonly stations: CanaryStationsPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async start(
    pullRequestId: ConfigPullRequestId,
    approval: CanaryApproval,
  ): Promise<CanaryStart> {
    const pullRequest = await this.pullRequests.find(pullRequestId);
    const { basedOn, proposing } = pullRequest ?? {};

    if (pullRequest?.current !== 'opened' || !basedOn || !proposing) {
      return refused('pull-request-not-open');
    }

    const { lineId, stationId } = pullRequest.station;
    const running = await this.canaries.runningAt(stationId);

    if (running) {
      return running.pullRequestId.equals(pullRequestId)
        ? { outcome: 'started', canary: running }
        : refused('station-has-canary');
    }

    const settings = await this.stations.settingsOf(lineId);

    if (!settings?.enabled) {
      return refused('canary-off');
    }

    const live = await this.configs.live(lineId, stationId);

    if (!live?.fingerprint.equals(basedOn)) {
      return refused('live-changed');
    }

    const candidate = await this.candidates.find(pullRequest.candidateId);

    if (!candidate?.fingerprint.equals(proposing)) {
      return refused('candidate-gone');
    }

    const now = this.clock.now();
    const ceiling =
      (await this.lines.stationSettings(lineId, stationId))?.search?.ceiling ??
      null;
    const canary = Canary.start({
      id: CanaryId.of(this.ids.generate()),
      station: pullRequest.station,
      pullRequestId,
      searchId: pullRequest.searchId,
      candidateId: pullRequest.candidateId,
      basedOn,
      proposing,
      commit: pullRequest.lastCommit,
      plan: {
        share: settings.share,
        margin: settings.margin,
        alpha: CANARY_ALPHA,
        endsAt: new Date(now.getTime() + settings.windowMilliseconds),
        onPass: settings.onPass,
        ceiling: ceiling?.amount ?? DEFAULT_CEILING.amount,
        currency: ceiling?.currency ?? DEFAULT_CEILING.currency,
      },
      approval,
      at: now,
    });
    const opened = await this.stations.open({
      canaryId: canary.id,
      workspaceId: pullRequest.workspaceId,
      lineId,
      stationId,
      block: candidate.block.value,
      share: canary.plan.share,
      endsAt: canary.plan.endsAt,
    });

    if (opened.outcome === 'refused') {
      return (
        (await this.startedMeanwhile(pullRequestId)) ??
        refused('variant-refused', opened.reason)
      );
    }

    try {
      await this.canaries.add(canary);
    } catch (error) {
      await this.stations
        .close(stationId, canary.id)
        .catch((closing: unknown) =>
          this.logger.warn(
            { err: closing, canaryId: canary.id.value },
            'A canary that was not kept could not close its station variant',
          ),
        );

      if (error instanceof CanaryRunningError) {
        return (
          (await this.startedMeanwhile(pullRequestId)) ??
          refused('station-has-canary')
        );
      }
      throw error;
    }

    return { outcome: 'started', canary };
  }

  // A person and a review approving the same pull request at once start one canary.
  private async startedMeanwhile(
    pullRequestId: ConfigPullRequestId,
  ): Promise<CanaryStart | null> {
    const running = (await this.canaries.ofPullRequest(pullRequestId)).find(
      (each) => each.isRunning,
    );

    return running ? { outcome: 'started', canary: running } : null;
  }
}
