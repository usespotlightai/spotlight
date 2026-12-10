import type { ChangeStackDto } from '@change-review/application/dto/change-stack.dto';
import type { UsageLimitsPort } from '@runs/application/ports/usage-limits.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// A stack still drafting waits while a usage limit holds the model account of the run it drafts from; it drafts once the limit lifts (R11-P3-4).
export const withUsageLimitWaits = async (
  stacks: readonly ChangeStackDto[],
  limits: UsageLimitsPort,
): Promise<ChangeStackDto[]> => {
  const drafting = [
    ...new Set(
      stacks.flatMap((each) =>
        each.state === 'generating' && each.runId !== null ? [each.runId] : [],
      ),
    ),
  ];

  if (drafting.length === 0) {
    return [...stacks];
  }

  const held = await limits.heldUntil(drafting.map((each) => RunId.of(each)));

  return stacks.map((each) =>
    each.state === 'generating' && each.runId !== null && held.has(each.runId)
      ? { ...each, waiting: 'usage-limit' }
      : each,
  );
};
