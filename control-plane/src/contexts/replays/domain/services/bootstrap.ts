import { bootstrapped } from '@shared-kernel/domain/services/bootstrap';

export interface RateInterval {
  readonly rate: number;
  readonly low: number;
  readonly high: number;
}

export const rateIntervalOf = (
  perTask: readonly number[],
  seed: string,
): RateInterval | null => {
  const read = bootstrapped(perTask, seed);

  return read && { rate: read.mean, low: read.low, high: read.high };
};
