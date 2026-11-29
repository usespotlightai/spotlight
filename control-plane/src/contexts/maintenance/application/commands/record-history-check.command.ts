import type { CheckOutcome } from '@maintenance/domain/value-objects/history-check';

export interface ReportedCheck {
  readonly correctionId: string;
  readonly outcome: CheckOutcome;
  readonly paths: readonly string[];
  readonly pathsOmitted: number;
}

export class RecordHistoryCheckCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    readonly command: string,
    readonly results: readonly ReportedCheck[],
  ) {}
}
