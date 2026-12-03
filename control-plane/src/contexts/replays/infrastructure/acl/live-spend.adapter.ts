import type { LineRunSpendPort } from '@insights/application/ports/line-run-spend.port';
import type { LiveSpendPort } from '@replays/application/ports/live-spend.port';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export class LiveSpend implements LiveSpendPort {
  constructor(private readonly runs: LineRunSpendPort) {}

  async of(
    lineId: LineId,
    from: Date,
    to: Date,
    currency: string,
  ): Promise<Money> {
    const spent = (await this.runs.between(lineId.value, from, to)).find(
      (each) => each.currency === currency,
    );

    return Money.of(Math.max(0, spent?.amount ?? 0), currency);
  }
}
