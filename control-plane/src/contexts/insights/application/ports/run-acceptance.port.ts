export type RunDisposition =
  | 'accepted'
  | 'sent-back'
  | 'asked'
  | 'failed'
  | 'other';

export const RUN_ACCEPTANCE = Symbol('RUN_ACCEPTANCE');

export interface RunAcceptancePort {
  acceptedRuns(runIds: readonly string[]): Promise<ReadonlyMap<string, string>>;

  dispositions(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, RunDisposition>>;

  // The runs whose work came back to their station, by the station-success rule: sent back or held, or handed on and back, with no outside cause.
  cameBack(runIds: readonly string[]): Promise<ReadonlySet<string>>;

  // Each run's number among its task's runs at its station; 1 for the station's first run of the task.
  runNumbers(runIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
}
