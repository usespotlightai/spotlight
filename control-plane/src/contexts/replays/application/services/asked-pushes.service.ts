import type { StationView } from '@replays/application/ports/lines.port';
import type { PullRequestHeadsPort } from '@replays/application/ports/pull-request-heads.port';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import {
  AskedPush,
  type PushStanding,
} from '@replays/domain/value-objects/asked-push.vo';
import type { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A check waits so long for all that is asked of GitHub, and goes on without it.
const ANSWER_WITHIN_MS = 5000;

export class AskedPushes {
  constructor(
    private readonly checks: ReplayCheckRepository,
    private readonly heads: PullRequestHeadsPort,
    private readonly clock: Pick<ClockPort, 'sleep'>,
    private readonly logger: LoggerPort,
  ) {}

  // The checks are read before the head: one that is not among them started after, and may be of a later push.
  async of(station: StationView, ref: PlannedRef): Promise<AskedPush> {
    const { commit, pullRequest } = ref;

    if (pullRequest === null) {
      return AskedPush.alone(ref);
    }

    const known = await this.checks.ofPullRequest(
      station.stationId,
      pullRequest,
    );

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
    const answered = new AbortController();

    try {
      const standing = await Promise.race([
        this.placeOf(workspaceId, repository, number, commit),
        this.clock.sleep(ANSWER_WITHIN_MS, answered.signal).then(() => null),
      ]);

      if (standing === null) {
        throw new Error('GitHub took too long to answer');
      }

      return standing;
    } catch (error) {
      this.logger.warn(
        { err: error, repository: repository.value, pullRequest: number },
        'GitHub did not say which push of a pull request is the newest; it is checked as if that were not asked',
      );

      return 'unknown';
    } finally {
      answered.abort();
    }
  }

  private async placeOf(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
    commit: string,
  ): Promise<PushStanding> {
    const head = await this.heads.headOf(workspaceId, { repository, number });

    if (!head) {
      return 'unknown';
    }
    if (AskedPush.isHead(commit, head)) {
      return 'newest';
    }

    const beside = AskedPush.besideHead(
      commit,
      head,
      await this.heads.lastSharedBy(
        workspaceId,
        repository,
        head.commit,
        commit,
      ),
    );

    return beside === 'older'
      ? AskedPush.besideBase(
          await this.heads.isOnBaseOrDefault(
            workspaceId,
            { repository, number },
            commit,
          ),
        )
      : beside;
  }
}
