import { cutText } from '@integrations/domain/services/cut-text';
import type { HookKey } from '@integrations/domain/value-objects/hook-key.vo';

export const SKIP_REASON_LIMIT = 1_000;

export class SkippedHook {
  private constructor(
    readonly hook: string,
    readonly because: string,
  ) {}

  static of(hook: HookKey, because: string): SkippedHook {
    return new SkippedHook(
      hook.value,
      cutText(because.trim(), SKIP_REASON_LIMIT),
    );
  }

  equals(other: SkippedHook): boolean {
    return this.hook === other.hook && this.because === other.because;
  }
}
