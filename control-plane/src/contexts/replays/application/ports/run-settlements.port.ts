export const RUN_SETTLEMENTS = Symbol('REPLAYS_RUN_SETTLEMENTS');

export interface RunSettlement {
  readonly settled: boolean;
  // Null for a run with no station verdict, such as one that failed.
  readonly sentBackOrHeld: boolean | null;
  readonly checkFailed: boolean;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
}

export interface RunSettlementsPort {
  of(runIds: readonly string[]): Promise<ReadonlyMap<string, RunSettlement>>;
}
