import type { ChangeStackDto } from '@change-review/application/dto/change-stack.dto';
import type { HeldHarnessesPort } from '@runs/application/ports/held-harnesses.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// A stack still drafting waits while a hold keeps the harness of the run it drafts from, at a usage limit or for a rejected credential; it drafts once the hold lifts (R11-P3-4, R11-P3-14).
export const withHarnessHoldWaits = async (
  stacks: readonly ChangeStackDto[],
  holds: HeldHarnessesPort,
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

  const held = await holds.heldFor(drafting.map((each) => RunId.of(each)));

  return stacks.map((each) => {
    const cause =
      each.state === 'generating' && each.runId !== null
        ? held.get(each.runId)
        : undefined;

    return cause ? { ...each, waiting: cause } : each;
  });
};
