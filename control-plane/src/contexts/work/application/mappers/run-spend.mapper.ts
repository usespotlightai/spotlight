import type { RunUsageFacts } from '@runs/application/ports/run-usage-reader.port';
import type { RunSpendDto } from '@work/application/dto/run-notes.dto';

export const RunSpendMapper = {
  toDto(usage: RunUsageFacts): RunSpendDto {
    if (!usage.known) {
      return { known: false, reason: usage.reason };
    }

    return {
      known: true,
      totalCost: usage.totalCost?.amount ?? null,
      meteredCost: usage.meteredCost?.amount ?? null,
      currency:
        usage.totalCost?.currency ?? usage.meteredCost?.currency ?? null,
      inputTokens: usage.tokens.input,
      outputTokens: usage.tokens.output,
      cacheReadTokens: usage.tokens.cacheRead,
      cacheWriteTokens: usage.tokens.cacheWrite,
    };
  },
};
