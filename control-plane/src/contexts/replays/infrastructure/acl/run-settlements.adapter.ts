import type { SettledRunsPort } from '@insights/application/ports/settled-runs.port';
import type {
  RunSettlement,
  RunSettlementsPort,
} from '@replays/application/ports/run-settlements.port';

export class InsightsRunSettlements implements RunSettlementsPort {
  constructor(private readonly settled: SettledRunsPort) {}

  async of(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, RunSettlement>> {
    return new Map(
      [...(await this.settled.of(runIds))].map(([runId, run]) => [
        runId,
        {
          settled: run.settled,
          sentBackOrHeld: run.sentBackOrHeld,
          checkFailed: run.checkFailed,
          cost: run.cost,
        },
      ]),
    );
  }
}
