import { InvalidRunnerPlacementError } from '@shared-kernel/domain/exceptions/invalid-runner-placement.error';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';

export const sendingRunnersProblem = (
  runners: readonly string[],
  fromNetwork: boolean,
): string | null => {
  if (runners.length > 0 && !fromNetwork) {
    return 'names the runners whose hosts send it. Only a request sent from the network has them. Please set from: network, or remove runners';
  }

  try {
    RunnerPlacement.of(runners);
    return null;
  } catch (error) {
    if (error instanceof InvalidRunnerPlacementError) {
      return error.because;
    }

    throw error;
  }
};

export const sendingHosts = (runners: readonly string[]): string =>
  runners.length === 0
    ? 'no host of the workspace'
    : `no host with the label ${runners.join(' or ')}`;
