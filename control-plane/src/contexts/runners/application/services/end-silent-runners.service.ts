import { reviseRunner } from '@runners/application/services/runner-revisions';
import { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const AT_ONCE = 200;

// A runner ends with its work or its reservation. One that nothing ended, as after a server that stopped in the middle, is ended here.
export class EndSilentRunners {
  constructor(
    private readonly runners: RunnerRepository,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async endSilent(): Promise<number> {
    const now = this.clock.now();
    let ended = 0;

    for (const { id } of await this.runners.silentSince(
      Runner.silentBefore(now),
      AT_ONCE,
    )) {
      try {
        const left = await reviseRunner(this.runners, id, (runner) =>
          runner.isSilentAt(now) ? runner.release(now) : runner,
        );

        if (left?.isDiscarded || left?.hasEnded) {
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
