import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// Where filing sends a pattern.
export const PATTERN_FILING_KINDS = [
  'task',
  'search',
  'memory',
  'team',
  'memory-change',
] as const;

export type PatternFilingKind = (typeof PATTERN_FILING_KINDS)[number];

export type PatternRoute =
  | { readonly kind: 'task'; readonly taskId: TaskId }
  | { readonly kind: 'search' }
  | { readonly kind: 'memory'; readonly proposalId: string }
  | { readonly kind: 'team' }
  | {
      readonly kind: 'memory-change';
      readonly revisionId: string;
      readonly retirementId: string;
    };
