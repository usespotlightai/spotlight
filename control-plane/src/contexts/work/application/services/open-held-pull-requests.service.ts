import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PullRequestOpeningHoldsPort } from '@work/application/ports/pull-request-opening-holds.port';
import type { OpenPullRequest } from '@work/application/services/open-pull-request.service';

export const OPEN_HELD_EVERY_MS = 30_000;

const AT_ONCE = 20;

/** Opens the pull requests GitHub's API limit held, once it reset. */
export class OpenHeldPullRequests {
  constructor(
    private readonly holds: Pick<PullRequestOpeningHoldsPort, 'due'>,
    private readonly opening: Pick<OpenPullRequest, 'openHeld'>,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    for (const hold of await this.holds.due(this.clock.now(), AT_ONCE)) {
      await this.opening.openHeld(hold).catch((error: unknown) => {
        this.logger.error(
          { err: error, taskId: hold.taskId.value },
          'Opening a pull request GitHub’s API limit held failed',
        );
      });
    }
  }
}
