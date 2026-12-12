export const SETTLED_RUNS = Symbol('SETTLED_RUNS');

// How a run ended for the people who took it: settled once a person labelled it, its task moved on, or the wait for a label ran out.
export interface SettledRun {
  readonly settled: boolean;
  // Failed at its station by the station-success rule: sent back, held, or its work came back. Null with no station verdict, as for a run that failed.
  readonly sentBackOrHeld: boolean | null;
  readonly checkFailed: boolean;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
}

export interface SettledRunsPort {
  of(runIds: readonly string[]): Promise<ReadonlyMap<string, SettledRun>>;
}
