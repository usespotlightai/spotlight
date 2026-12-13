import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import type { DeferredMoveRow } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';

// One mapping for a move the line keeps for later: a note's deferred move and a hold's held move (R11-P3-49).
export const toDeferredMove = (row: DeferredMoveRow): DeferredMove =>
  DeferredMove.moveTo(
    StationId.of(row.to),
    row.why ?? null,
    nonEmpty(row.happening) ? Happening.of(row.happening) : null,
  );

export const toDeferredMoveRow = (move: DeferredMove): DeferredMoveRow => ({
  to: move.to.value,
  why: move.why,
  happening: move.happening?.value ?? null,
});
