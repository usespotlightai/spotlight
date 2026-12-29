import type { HookBrief } from '@integrations/domain/value-objects/hook-brief.vo';
import type { SkippedHook } from '@integrations/domain/value-objects/skipped-hook.vo';

const BEFORE_BUDGET_MS = 60_000;

const sameItems = <T extends { equals(other: T): boolean }>(
  one: readonly T[],
  other: readonly T[],
): boolean =>
  one.length === other.length &&
  one.every((each, at) => each.equals(other[at]));

export class HookDecision {
  private constructor(
    readonly denyReason: string | null,
    readonly sections: readonly HookBrief[],
    readonly skipped: readonly SkippedHook[],
    // A hook had no say in it, because it failed, was broken or gave no answer.
    readonly afterFailure: boolean = false,
  ) {}

  static budgetFrom(at: Date, until: Date | null): Date {
    return new Date(
      Math.min(
        until?.getTime() ?? Number.POSITIVE_INFINITY,
        at.getTime() + BEFORE_BUDGET_MS,
      ),
    );
  }

  static allowed(
    sections: readonly HookBrief[] = [],
    skipped: readonly SkippedHook[] = [],
  ): HookDecision {
    return new HookDecision(null, [...sections], [...skipped]);
  }

  static denied(reason: string): HookDecision {
    return new HookDecision(reason.trim(), [], []);
  }

  static onBrokenHook(
    hook: string,
    broken: string,
    blocks: boolean,
  ): HookDecision {
    return blocks
      ? HookDecision.denied(
          `Hook ${hook} is broken and blocks on failure. Reason: ${broken}`,
        )
      : HookDecision.allowed();
  }

  static onUnansweredCondition(
    hook: string,
    reason: string,
    blocks: boolean,
  ): HookDecision {
    return blocks
      ? HookDecision.denied(
          `The condition of hook ${hook} ${reason}, so the action was not allowed.`,
        )
      : HookDecision.allowed();
  }

  withFailure(): HookDecision {
    return new HookDecision(this.denyReason, this.sections, this.skipped, true);
  }

  get denies(): boolean {
    return this.denyReason !== null;
  }

  equals(other: HookDecision): boolean {
    return (
      this.denyReason === other.denyReason &&
      this.afterFailure === other.afterFailure &&
      sameItems(this.sections, other.sections) &&
      sameItems(this.skipped, other.skipped)
    );
  }
}
