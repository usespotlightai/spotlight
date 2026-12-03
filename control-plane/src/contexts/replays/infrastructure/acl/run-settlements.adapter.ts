import type {
  SettledRun,
  SettledRunsPort,
} from '@insights/application/ports/settled-runs.port';
import type {
  RunSettlement,
  RunSettlementsPort,
} from '@replays/application/ports/run-settlements.port';

// Run facts read at once; a canary reads thousands of runs.
const RUNS_AT_ONCE = 500;

export class InsightsRunSettlements implements RunSettlementsPort {
  constructor(private readonly settled: SettledRunsPort) {}

  async of(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, RunSettlement>> {
    const read: [string, SettledRun][] = [];

    for (let at = 0; at < runIds.length; at += RUNS_AT_ONCE) {
      read.push(
        ...(await this.settled.of(runIds.slice(at, at + RUNS_AT_ONCE))),
      );
    }

    return new Map(
      read.map(([runId, run]) => [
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
