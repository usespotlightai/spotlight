import type { StationView } from '@replays/application/ports/lines.port';
import type { PullRequestHeadsPort } from '@replays/application/ports/pull-request-heads.port';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import {
  AskedPush,
  type PushStanding,
} from '@replays/domain/value-objects/asked-push.vo';
import type { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export class AskedPushes {
  constructor(
    private readonly checks: ReplayCheckRepository,
    private readonly heads: PullRequestHeadsPort,
    private readonly logger: LoggerPort,
  ) {}

  // The checks are read before the head: one that is not among them started after, and may be of a later push.
  async of(station: StationView, ref: PlannedRef): Promise<AskedPush> {
    const { commit, pullRequest } = ref;
    const known =
      pullRequest === null
        ? []
        : await this.checks.ofPullRequest(station.stationId, pullRequest);

    if (pullRequest === null || known.length === 0) {
      return AskedPush.first(ref);
    }

    return AskedPush.of(
      ref,
      commit === null
        ? 'unknown'
        : await this.standingOf(station, commit, pullRequest),
      known,
    );
  }

  private async standingOf(
    { workspaceId, source }: StationView,
    commit: string,
    number: number,
  ): Promise<PushStanding> {
    if (!source) {
      return 'unknown';
    }

    const { repository } = source;

    try {
      const head = await this.heads.headOf(workspaceId, { repository, number });

      if (!head) {
        return 'unknown';
      }

      return AskedPush.isAtHead(commit, head)
        ? 'newest'
        : AskedPush.besideHead(
            head,
            await this.heads.lastSharedBy(
              workspaceId,
              repository,
              head.commit,
              commit,
            ),
          );
    } catch (error) {
      this.logger.warn(
        { err: error, repository: repository.value, pullRequest: number },
        'GitHub did not say which push of a pull request is the newest; a check asked for again stops no other',
      );

      return 'unknown';
    }
  }
}
