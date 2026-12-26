import type {
  ConfigPullRequestAt,
  ConfigRepositoryPort,
} from '@replays/application/ports/config-repository.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// How GitHub has a config pull request; unknown when it does not say. Its newest commit, which is the one that merged once it did, is the known one or another, which somebody pushed.
export interface PullRequestStanding {
  readonly state: 'open' | 'closed' | 'merged' | 'unknown';
  readonly newest: 'known' | 'other' | 'unknown';
}

export const UNKNOWN_STANDING: PullRequestStanding = {
  state: 'unknown',
  newest: 'unknown',
};

// Asked before Spotlight says that a pull request is to merge, and after a merge that failed: somebody may have merged or closed it first, or GitHub merged it and its answer was lost.
export const standingOf = async (
  configs: Pick<ConfigRepositoryPort, 'statusOf'>,
  logger: Pick<LoggerPort, 'warn'>,
  workspaceId: WorkspaceId,
  at: ConfigPullRequestAt,
  known: string | null,
): Promise<PullRequestStanding> => {
  try {
    const { state, head } = await configs.statusOf(workspaceId, at);

    return {
      state,
      newest:
        known === null || head === null
          ? 'unknown'
          : head === known
            ? 'known'
            : 'other',
    };
  } catch (error) {
    logger.warn(
      { err: error, repository: at.repository.value, number: at.number },
      'GitHub did not say how a config pull request stands',
    );

    return UNKNOWN_STANDING;
  }
};
