import type {
  ChangeStackDto,
  StackWaitDto,
} from '@change-review/application/dto/change-stack.dto';
import type { DraftingWaitsPort } from '@change-review/application/ports/drafting-waits.port';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import { draftRestOf } from '@change-review/domain/services/held-stacks';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { HeldHarnessesPort } from '@runs/application/ports/held-harnesses.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

type ShownDraft = Pick<ChangeStackDto, 'id' | 'state' | 'runId'>;

const NOTHING_ELSE = { quiet: null, image: null, harness: null };

/** Tells what stacks still drafting wait for. It only reads, and only about those. */
export class StackWaits {
  constructor(
    private readonly stacks: Pick<ChangeStackRepository, 'find' | 'ofTask'>,
    private readonly sessions: DraftingWaitsPort,
    private readonly holds: HeldHarnessesPort,
    private readonly clock: Pick<ClockPort, 'now'>,
  ) {}

  shownWith(stacks: readonly ChangeStackDto[]): Promise<ChangeStackDto[]> {
    return Promise.all(
      stacks.map(async (each) => ({
        ...each,
        waitsFor: await this.of(each),
      })),
    );
  }

  async of(shown: ShownDraft): Promise<StackWaitDto | null> {
    if (shown.state !== 'generating') {
      return null;
    }

    const stack = await this.stacks.find(ChangeStackId.of(shown.id));

    // It settled since it was read.
    if (stack?.state !== 'generating') {
      return null;
    }

    return (
      (await this.runnerFor(stack)) ??
      (await this.holdOn(stack)) ??
      (await this.restOf(stack))
    );
  }

  private async runnerFor(stack: ChangeStack): Promise<StackWaitDto | null> {
    return stack.held || stack.awaitsDraft
      ? null
      : this.sessions.of(stack.workspaceId, stack.draftingRound());
  }

  // It drafts from a run whose harness a hold keeps from starting (R11-P3-4, R11-P3-14).
  private async holdOn(stack: ChangeStack): Promise<StackWaitDto | null> {
    if (!stack.runId) {
      return null;
    }

    const hold = (await this.holds.heldFor([stack.runId])).get(
      stack.runId.value,
    );

    return hold
      ? {
          ...NOTHING_ELSE,
          reason: hold.cause,
          until: hold.until.toISOString(),
        }
      : null;
  }

  private async restOf(stack: ChangeStack): Promise<StackWaitDto | null> {
    const now = this.clock.now();

    if (!stack.restsUntil(now)) {
      return null;
    }

    const rest = draftRestOf(
      stack,
      stack.taskId ? await this.stacks.ofTask(stack.taskId) : [],
      now,
    );

    return (
      rest && {
        ...NOTHING_ELSE,
        reason: rest.reason,
        until: rest.reason === 'next-try' ? rest.until.toISOString() : null,
      }
    );
  }
}
