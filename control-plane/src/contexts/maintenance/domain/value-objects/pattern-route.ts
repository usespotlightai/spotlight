import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const PATTERN_ROUTE_KINDS = [
  'task',
  'search',
  'memory',
  'team',
  'memory-change',
  'config',
] as const;

export type PatternRouteKind = (typeof PATTERN_ROUTE_KINDS)[number];

// Where filing sends a pattern: everywhere but a fix a person made by hand.
export type PatternFilingKind = Exclude<PatternRouteKind, 'config'>;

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
