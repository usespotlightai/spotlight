import type { SandboxesPort } from '@runners/application/ports/sandboxes.port';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class SandboxLeases {
  constructor(
    private readonly sandboxes: SandboxesPort,
    private readonly runs: RunRepository,
    private readonly clock: ClockPort,
  ) {}

  // Its next attempt may hold a sandbox by the time this is heard: the claims hear of the free run at the same moment.
  runLeft(runId: RunId, attempt: number): Promise<void> {
    return this.sandboxes.releaseRun(runId.value, this.clock.now(), attempt);
  }

  async runEnded(runId: RunId): Promise<void> {
    const run = await this.runs.findById(runId);

    return run?.sandboxIsRejoinable
      ? this.sandboxes.releaseRun(runId.value, this.clock.now())
      : this.sandboxes.retireRun(runId.value, this.clock.now());
  }
}
