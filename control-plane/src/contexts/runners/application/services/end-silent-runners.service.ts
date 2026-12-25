import { reviseRunner } from '@runners/application/services/runner-revisions';
import { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

const AT_ONCE = 200;

// A runner ends with its work or its reservation. One that nothing ended, as after a server that stopped in the middle, is ended here.
export class EndSilentRunners {
  constructor(
    private readonly runners: RunnerRepository,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // One page of them a sweep. It goes on past a page where it could end none, so that runners it cannot read never keep the others waiting.
  async endSilent(): Promise<number> {
    const now = this.clock.now();
    let after: RunnerId | null = null;

    for (;;) {
      const page: readonly RunnerId[] = await this.runners.silentIds(
        Runner.silentBefore(now),
        after,
        AT_ONCE,
      );
      const ended = await this.endEach(page, now);

      if (ended > 0 || page.length < AT_ONCE) {
        return ended;
      }

      after = page[page.length - 1];
    }
  }

  private async endEach(ids: readonly RunnerId[], now: Date): Promise<number> {
    let ended = 0;

    for (const id of ids) {
      try {
        let silent = false as boolean;
        const left = await reviseRunner(this.runners, id, (runner) => {
          silent = runner.isSilentAt(now);
          return silent ? runner.release(now) : runner;
        });

        if (left && silent) {
          ended++;
        }
      } catch (error) {
        this.logger.error(
          { err: error, runner: id.value },
          'Ending a silent runner',
        );
      }
    }

    return ended;
  }
}
