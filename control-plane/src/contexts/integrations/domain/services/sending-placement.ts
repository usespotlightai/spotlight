import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';

export const sendingPlacementProblem = (
  placement: RunnerPlacement,
  fromNetwork: boolean,
): string | null =>
  fromNetwork || placement.isAnywhere ? null : 'goes only with from: network';
