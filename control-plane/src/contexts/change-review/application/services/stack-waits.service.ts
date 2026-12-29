import type {
  ChangeStackDto,
  StackWaitDto,
} from '@change-review/application/dto/change-stack.dto';
import type {
  DraftingWaitsPort,
  SessionWaitDto,
} from '@change-review/application/ports/drafting-waits.port';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import {
  comparedToRest,
  draftRestOf,
  readyToCompare,
} from '@change-review/domain/services/held-stacks';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { StackInLine } from '@change-review/domain/value-objects/stack-in-line.vo';
import type { HeldHarnessesPort } from '@runs/application/ports/held-harnesses.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

type ShownDraft = Pick<ChangeStackDto, 'id' | 'state'>;

const NOTHING_ELSE = { stopsAt: null, quiet: null, image: null, harness: null };

/** Tells what stacks still drafting wait for. It only reads, and only about those. */
export class StackWaits {
  constructor(
    private readonly stacks: Pick<
      ChangeStackRepository,
      'inLineWith' | 'ofIds'
    >,
    private readonly sessions: DraftingWaitsPort,
    private readonly holds: HeldHarnessesPort,
    private readonly clock: Pick<ClockPort, 'now'>,
  ) {}

  async shownWith(
    stacks: readonly ChangeStackDto[],
  ): Promise<ChangeStackDto[]> {
    const line = await this.lineOf(stacks);

    return Promise.all(
      stacks.map(async (each) => ({
        ...each,
        waitsFor: await this.waitOf(each, line),
      })),
    );
  }

  async of(shown: ShownDraft): Promise<StackWaitDto | null> {
    return this.waitOf(shown, await this.lineOf([shown]));
  }

  // One read for all that are shown together, without the changes they show.
  private async lineOf(
    shown: readonly ShownDraft[],
  ): Promise<readonly StackInLine[]> {
    const drafts = shown.filter((each) => each.state === 'generating');

    return drafts.length === 0
      ? []
      : this.stacks.inLineWith(drafts.map((each) => ChangeStackId.of(each.id)));
  }

  private async waitOf(
    shown: ShownDraft,
    line: readonly StackInLine[],
  ): Promise<StackWaitDto | null> {
    const stack =
      shown.state === 'generating'
        ? line.find((each) => each.id.value === shown.id)
        : undefined;

    // It settled since it was read, or nobody looked at it yet.
    if (stack?.state !== 'generating' || stack.held) {
      return null;
    }

    // Once a session is ordered, its own run says what keeps it. That may be another one than the run it drafts from.
    return stack.awaitsDraft
      ? ((await this.holdOn(stack)) ?? this.restOf(stack, line))
      : this.whileWaited(
          stack,
          await this.sessions.of(stack.workspaceId, stack.round),
        );
  }

  // It is to draft from a run whose harness a hold keeps from starting (R11-P3-4, R11-P3-14).
  private async holdOn(stack: StackInLine): Promise<StackWaitDto | null> {
    if (!stack.runId) {
      return null;
    }

    const hold = (await this.holds.heldFor([stack.runId])).get(
      stack.runId.value,
    );

    return this.whileWaited(
      stack,
      hold
        ? {
            ...NOTHING_ELSE,
            reason: hold.cause,
            until: hold.until.toISOString(),
          }
        : null,
    );
  }

  // A hold can last for days, and the stack gives up before that.
  private whileWaited(
    stack: StackInLine,
    wait: SessionWaitDto | null,
  ): StackWaitDto | null {
    if (!wait) {
      return null;
    }

    const stopsAt = stack.waitsUntil(this.clock.now());

    return wait.until !== null && new Date(wait.until) > stopsAt
      ? { ...wait, until: null, stopsAt: stopsAt.toISOString() }
      : { ...wait, stopsAt: null };
  }

  private async changesOf(
    ids: readonly ChangeStackId[],
  ): Promise<readonly ChangeStack[]> {
    return ids.length === 0 ? [] : this.stacks.ofIds(ids);
  }

  private async restOf(
    stack: StackInLine,
    line: readonly StackInLine[],
  ): Promise<StackWaitDto | null> {
    const now = this.clock.now();
    const first = await this.changesOf(comparedToRest(stack, line, now));
    const ready = await this.changesOf(readyToCompare(stack, line, first));
    const rest = draftRestOf(stack, [...first, ...ready], now);

    return (
      rest && {
        ...NOTHING_ELSE,
        reason: rest.reason,
        until: rest.reason === 'next-try' ? rest.until.toISOString() : null,
      }
    );
  }
}
