import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ToolUsesPort } from '@work/application/ports/tool-uses.port';
import { toolUsesKeptSince } from '@work/domain/services/tool-use-retention';

const PURGE_BATCH = 5_000;

export class PurgeToolUses {
  constructor(
    private readonly uses: ToolUsesPort,
    private readonly clock: ClockPort,
  ) {}

  async purge(): Promise<number> {
    const before = toolUsesKeptSince(this.clock.now());
    let purged = 0;

    for (;;) {
      const now = await this.uses.purgeBefore(before, PURGE_BATCH);
      purged += now;

      if (now < PURGE_BATCH) {
        return purged;
      }
    }
  }
}
