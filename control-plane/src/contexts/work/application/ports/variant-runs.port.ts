export const VARIANT_RUNS = Symbol('VARIANT_RUNS');

// A task run ordered while its station ran a variant, and the arm it took.
export interface VariantRun {
  readonly runId: string;
  readonly taskId: string;
  readonly arm: 'live' | 'variant';
  readonly orderedAt: Date;
}

// A task run on a station's live config.
export interface LiveRun {
  readonly runId: string;
  readonly taskId: string;
}

export interface VariantRunsPort {
  ofVariant(variantId: string): Promise<readonly VariantRun[]>;

  // Task runs ordered at the station since then on its live config, outside any variant's arm.
  liveAt(stationId: string, since: Date): Promise<readonly LiveRun[]>;
}
