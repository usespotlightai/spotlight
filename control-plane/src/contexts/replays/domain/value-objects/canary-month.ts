import type { Money } from '@replays/domain/value-objects/money.vo';

// The canary_monthly_ceiling a line writes, or, left out, one Spotlight sizes to what the line's canary proposals and canaries need.
export type CanaryMonth =
  | { readonly kind: 'written'; readonly ceiling: Money }
  | { readonly kind: 'sized' };
