import type { Money } from '@replays/domain/value-objects/money.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export const LIVE_SPEND = Symbol('REPLAYS_LIVE_SPEND');

export interface LiveSpendPort {
  // What the line's task runs that ended in the window cost, in the currency.
  of(lineId: LineId, from: Date, to: Date, currency: string): Promise<Money>;
}
