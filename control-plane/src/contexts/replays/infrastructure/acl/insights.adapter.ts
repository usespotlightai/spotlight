import type {
  RunAcceptancePort,
  RunDisposition,
} from '@insights/application/ports/run-acceptance.port';
import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const outcomeOf = (disposition: RunDisposition): OriginalOutcome => {
  switch (disposition) {
    case 'accepted':
      return 'accepted';
    case 'sent-back':
      return 'sent-back';
    case 'asked':
      return 'asked';
    case 'failed':
      return 'failed';
    case 'other':
      return 'other';
  }
};

export class Insights implements InsightsPort {
  constructor(private readonly acceptance: RunAcceptancePort) {}

  async acceptedChangesOf(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, RunId>> {
    const accepted = await this.acceptance.acceptedRuns(
      runs.map((each) => each.value),
    );

    return new Map(
      [...accepted].map(([run, change]) => [run, RunId.of(change)]),
    );
  }

  async originalOutcomes(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, OriginalOutcome>> {
    const dispositions = await this.acceptance.dispositions(
      runs.map((each) => each.value),
    );

    return new Map(
      [...dispositions].map(([run, disposition]) => [
        run,
        outcomeOf(disposition),
      ]),
    );
  }

  cameBackOf(runs: readonly RunId[]): Promise<ReadonlySet<string>> {
    return this.acceptance.cameBack(runs.map((each) => each.value));
  }

  runNumbersOf(runs: readonly RunId[]): Promise<ReadonlyMap<string, number>> {
    return this.acceptance.runNumbers(runs.map((each) => each.value));
  }

  laterRunsOf(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    return this.acceptance.laterRuns(runs.map((each) => each.value));
  }
}
