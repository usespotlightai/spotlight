import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const PATTERN_ROUTE_KINDS = [
  'task',
  'search',
  'memory',
  'team',
  'memory-change',
] as const;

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
    };
