export type RunDisposition =
  | 'accepted'
  | 'sent-back'
  | 'asked'
  | 'failed'
  | 'other';

export const RUN_ACCEPTANCE = Symbol('RUN_ACCEPTANCE');

export interface RunAcceptancePort {
  // For each run, the latest run of its task at its station whose work people kept: one they accepted, or one its station kept by the station-success rule, as a run handed on and kept.
  acceptedRuns(runIds: readonly string[]): Promise<ReadonlyMap<string, string>>;

  dispositions(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, RunDisposition>>;

  // The runs whose work came back to their station, by the station-success rule: sent back or held, or handed on and back, with no outside cause.
  cameBack(runIds: readonly string[]): Promise<ReadonlySet<string>>;

  // Each run's number among its task's runs at its station; 1 for the station's first run of the task.
  runNumbers(runIds: readonly string[]): Promise<ReadonlyMap<string, number>>;

  // Each run's later runs of its task at its station, by run number.
  laterRuns(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>>;
}
