import { cutText } from '@integrations/domain/services/cut-text';
import type { HookKey } from '@integrations/domain/value-objects/hook-key.vo';

export const BRIEF_LIMIT = 4_000;

export type WrittenBrief =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failed'; readonly because: string };

export class HookBrief {
  private constructor(
    readonly hook: string,
    readonly text: string,
  ) {}

  static from(hook: HookKey, text: string): HookBrief | null {
    const trimmed = text.trim();

    return trimmed === ''
      ? null
      : new HookBrief(hook.value, cutText(trimmed, BRIEF_LIMIT));
  }

  equals(other: HookBrief): boolean {
    return this.hook === other.hook && this.text === other.text;
  }
}
