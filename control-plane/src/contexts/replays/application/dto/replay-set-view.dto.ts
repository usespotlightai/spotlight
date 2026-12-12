import type { Forbidden } from '@shared-kernel/application/dto/resource-outcomes.dto';

export interface ReplaySetEntryViewDto {
  readonly runId: string;
  readonly taskId: string;
  readonly title: string | null;
  readonly endedAt: string;
  readonly addedAt: string;
}

export interface DroppedRunViewDto {
  readonly runId: string;
  readonly droppedAt: string;
}

export interface ReplaySetViewDto {
  readonly setId: string;
  readonly stationId: string;
  readonly entries: readonly ReplaySetEntryViewDto[];
  readonly dropped: readonly DroppedRunViewDto[];
  readonly stationGone: boolean;
  // While its refreshes fail, when Spotlight tries again; null while they succeed.
  readonly refreshRetryAt: string | null;
}

export type ReplaySetEntryDropped =
  | { readonly outcome: 'dropped'; readonly set: ReplaySetViewDto }
  | Forbidden;
