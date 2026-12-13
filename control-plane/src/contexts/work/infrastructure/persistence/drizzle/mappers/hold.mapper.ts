import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { Hold, type HoldStage } from '@work/domain/entities/hold.entity';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { UNSAID_HOLD_VERDICT } from '@work/domain/value-objects/hold-verdict';
import { toDeferredMove } from '@work/infrastructure/persistence/drizzle/mappers/deferred-move.mapper';
import type { taskHold } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';

export type HoldRow = typeof taskHold.$inferSelect;

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('hold', problem);

const stageOf = (row: HoldRow): HoldStage => {
  const heldMove = nonEmpty(row.heldMoveTo)
    ? toDeferredMove({
        to: row.heldMoveTo,
        why: row.heldMoveWhy,
        happening: row.heldMoveHappening,
      })
    : null;

  if (row.endedAt === null || row.end === null) {
    if (row.endedAt !== null || row.end !== null) {
      throw inconsistent('ended without a resume, or has a resume while open');
    }

    if (row.fromHeads.length > 0 || row.toHeads.length > 0) {
      throw inconsistent('has checkout heads while open');
    }

    if (row.verdict !== UNSAID_HOLD_VERDICT) {
      throw inconsistent('is exploring while open');
    }

    return { kind: 'open', heldMove };
  }

  if (heldMove) {
    throw inconsistent('holds a move after it ended');
  }

  return {
    kind: 'ended',
    at: row.endedAt,
    end: row.end,
    verdict: row.verdict,
    fromHeads: row.fromHeads.map((each) => CheckoutHead.rehydrate(each)),
    toHeads: row.toHeads.map((each) => CheckoutHead.rehydrate(each)),
  };
};

export const holdOf = (row: HoldRow): Hold =>
  Hold.rehydrate({
    id: HoldId.of(row.id),
    by: UserId.of(row.heldBy),
    chat: nonEmpty(row.chatId) ? ChatId.of(row.chatId) : null,
    stationId: StationId.of(row.stationId),
    from: nonEmpty(row.fromRunId) ? RunId.of(row.fromRunId) : null,
    turns: row.turnRunIds.map((each) => RunId.of(each)),
    startedAt: row.startedAt,
    stage: stageOf(row),
  });
