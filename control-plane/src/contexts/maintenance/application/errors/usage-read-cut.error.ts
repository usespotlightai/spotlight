export class UsageReadCutError extends Error {
  constructor(input: {
    readonly detector: string;
    readonly lineId: string;
    readonly stationId: string;
    readonly cap: number;
  }) {
    super(
      `The ${input.detector} read of line ${input.lineId} at station ${input.stationId} reached its cap of ${input.cap} runs, so it measures nothing there`,
    );
    this.name = 'UsageReadCutError';
  }
}
