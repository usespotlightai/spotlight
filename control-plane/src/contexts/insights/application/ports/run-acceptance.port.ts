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
}
