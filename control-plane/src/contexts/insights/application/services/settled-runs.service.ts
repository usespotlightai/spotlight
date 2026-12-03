import type {
  SettledRun,
  SettledRunsPort,
} from '@insights/application/ports/settled-runs.port';
import type { StationFactsPort } from '@insights/application/ports/station-facts.port';
import { settledRunOf } from '@insights/domain/services/settled-run';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class SettledRuns implements SettledRunsPort {
  constructor(
    private readonly facts: StationFactsPort,
    private readonly clock: ClockPort,
  ) {}

  async of(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, SettledRun>> {
    if (runIds.length === 0) {
      return new Map();
    }

    const now = this.clock.now();
    const facts = await this.facts.ofRuns(
      [...new Set(runIds)].map((each) => RunId.of(each)),
    );

    return new Map(
      facts.map((fact) => {
        const spend = fact.usage?.spend ?? null;

        return [
          fact.runId.value,
          {
            ...settledRunOf(fact, now),
            cost: spend && { amount: spend.amount, currency: spend.currency },
          },
        ] as const;
      }),
    );
  }
}
