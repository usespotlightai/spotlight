import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// Where filing sends a pattern.
export const PATTERN_FILING_KINDS = [
  'task',
  'search',
  'memory',
  'team',
  'memory-change',
] as const;

export type PatternFilingKind = (typeof PATTERN_FILING_KINDS)[number];

// And a fix a person made in the station config by hand.
export const PATTERN_ROUTE_KINDS = [...PATTERN_FILING_KINDS, 'config'] as const;

export type PatternRouteKind = (typeof PATTERN_ROUTE_KINDS)[number];

export type PatternRoute =
  | { readonly kind: 'task'; readonly taskId: TaskId }
  | { readonly kind: 'search' }
  | { readonly kind: 'memory'; readonly memoryId: string }
  | { readonly kind: 'team' }
  | {
      readonly kind: 'memory-change';
      readonly memoryId: string;
      readonly upkeepId: string;
    }
  // A person changed the station config by hand to fix it.
  | { readonly kind: 'config'; readonly by: UserId };
