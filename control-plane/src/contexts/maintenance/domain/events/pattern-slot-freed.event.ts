import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

// A pattern no longer holds one of its line's maintenance slots.
export class PatternSlotFreed implements DomainEvent {
  readonly kind = 'pattern.slot-freed';

  constructor(
    readonly patternId: PatternId,
    readonly lineId: LineId,
  ) {}
}
