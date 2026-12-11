import type { WarmSandboxOrder } from '@runners/application/ports/warm-sandboxes.port';
import type { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import type { WarmLine } from '@runs/domain/value-objects/warm-line.vo';

export const warmSandboxOrderOf = (
  line: WarmLine,
  fingerprint: WarmFingerprint,
): WarmSandboxOrder => ({
  workspaceId: line.workspaceId.value,
  lineId: line.id.value,
  placement: {
    labelGroups: line.placement.labelGroups,
    image: line.placement.image?.value ?? null,
    workingCopies: line.placement.workingCopies.toParts(),
  },
  checkouts: line.checkouts.map((each) => ({
    path: each.path,
    setup: each.setup,
  })),
  fingerprint: fingerprint.value,
});
