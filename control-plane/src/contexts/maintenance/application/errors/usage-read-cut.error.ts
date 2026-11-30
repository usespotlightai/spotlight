export class UsageReadCutError extends Error {
  constructor(input: {
    readonly detector: string;
    readonly lineId: string;
    readonly stationId: string;
    readonly cap: { readonly most: number; readonly of: string };
  }) {
    super(
      `The ${input.detector} read of line ${input.lineId} at station ${input.stationId} reached its cap of ${input.cap.most} ${input.cap.of}, so it measures nothing there`,
    );
    this.name = 'UsageReadCutError';
  }
}
