import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';

export const sendingHosts = (placement: RunnerPlacement): string =>
  placement.isAnywhere
    ? 'no host of the workspace'
    : `no host with the label ${placement.requiredLabels.join(' or ')}`;
