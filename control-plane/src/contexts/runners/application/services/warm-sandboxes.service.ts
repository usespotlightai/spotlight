import type {
  KeptWarmSandbox,
  LostWarmSandbox,
  WarmSandboxesPort,
  WarmSandboxOrder,
} from '@runners/application/ports/warm-sandboxes.port';
import { reviseOrRemoveSandbox } from '@runners/application/services/sandbox-revisions';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const warmPartOf = (order: WarmSandboxOrder): WarmPart =>
  WarmPart.of({
    lineId: LineId.of(order.lineId),
    placement: RunnerPlacement.ofLabelGroups(
      order.placement.labelGroups,
      order.placement.image === null
        ? null
        : RunnerImage.of(order.placement.image),
    ).keeping(WorkingCopyRequirement.fromParts(order.placement.workingCopies)),
    checkouts: order.checkouts,
    fingerprint: order.fingerprint,
  });

export class WarmSandboxes implements WarmSandboxesPort {
  constructor(
    private readonly sandboxes: SandboxRepository,
    private readonly ids: IdGeneratorPort,
    private readonly logger: LoggerPort,
  ) {}

  async kept(): Promise<readonly KeptWarmSandbox[]> {
    return (await this.sandboxes.openWarm()).flatMap((sandbox) =>
      sandbox.warm && sandbox.keptForRuns
        ? [
            {
              id: sandbox.id.value,
              workspaceId: sandbox.workspaceId.value,
              lineId: sandbox.warm.lineId.value,
              fingerprint: sandbox.warm.fingerprint,
              placed: sandbox.isPlaced,
            },
          ]
        : [],
    );
  }

  async lostSince(cutoff: Date): Promise<readonly LostWarmSandbox[]> {
    return (await this.sandboxes.lostWarmSince(cutoff)).flatMap((sandbox) =>
      sandbox.warm && sandbox.lostWhileWarm
        ? [
            {
              lineId: sandbox.warm.lineId.value,
              fingerprint: sandbox.warm.fingerprint,
            },
          ]
        : [],
    );
  }

  async request(order: WarmSandboxOrder, at: Date): Promise<void> {
    const requested = Sandbox.requestWarm({
      id: SandboxId.of(this.ids.generate()),
      workspaceId: WorkspaceId.of(order.workspaceId),
      warm: warmPartOf(order),
      at,
    });

    await this.sandboxes.add(requested);

    this.logger.info(
      {
        sandboxId: requested.id.value,
        workspaceId: order.workspaceId,
        lineId: order.lineId,
      },
      'Requested a warm sandbox',
    );
  }

  async retire(sandboxId: string): Promise<void> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));
    const retired =
      found &&
      (await reviseOrRemoveSandbox(this.sandboxes, found, (sandbox) =>
        sandbox.retireWarm(),
      ));

    if (retired?.kind === 'saved') {
      this.logger.info(
        { sandboxId, hostId: retired.sandbox.hostId?.value ?? null },
        'Draining a warm sandbox its line no longer needs',
      );
    }
  }
}
