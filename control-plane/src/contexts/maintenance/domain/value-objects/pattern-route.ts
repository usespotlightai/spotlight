import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export type PatternRoute =
  | { readonly kind: 'task'; readonly taskId: TaskId }
  | { readonly kind: 'search' }
  | { readonly kind: 'memory'; readonly memoryId: string };
