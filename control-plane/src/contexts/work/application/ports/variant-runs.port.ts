export const VARIANT_RUNS = Symbol('VARIANT_RUNS');

// A task run ordered while its station ran a variant, and the arm it took.
export interface VariantRun {
  readonly runId: string;
  readonly taskId: string;
  readonly arm: 'live' | 'variant';
  readonly orderedAt: Date;
}

export interface VariantRunsPort {
  ofVariant(variantId: string): Promise<readonly VariantRun[]>;
}
