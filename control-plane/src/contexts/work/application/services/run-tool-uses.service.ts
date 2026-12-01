import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { RunToolUseReaderPort } from '@work/application/ports/run-tool-use-reader.port';
import type {
  RunTools,
  RunToolUsesPort,
} from '@work/application/ports/run-tool-uses.port';
import { toolsUsedBy } from '@work/domain/services/tool-use-retention';

export class RunToolUses implements RunToolUsesPort {
  constructor(
    private readonly reader: RunToolUseReaderPort,
    private readonly clock: ClockPort,
  ) {}

  async of(runIds: readonly string[]): Promise<readonly RunTools[]> {
    if (runIds.length === 0) {
      return [];
    }

    const now = this.clock.now();

    return (await this.reader.of(runIds)).map((row) => ({
      runId: row.runId,
      tools: row.tools,
      used: toolsUsedBy({ ...row, now }),
    }));
  }
}
