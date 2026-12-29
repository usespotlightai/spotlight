import type { WarmSandboxesPort } from '@runners/application/ports/warm-sandboxes.port';
import type { WarmSandboxKeepingPort } from '@runs/application/ports/warm-sandbox-keeping.port';
import type {
  KeptWarmSandbox,
  LostWarmSandbox,
  WarmSandboxRequest,
} from '@runs/domain/services/warm-sandbox-demand';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import { warmSandboxOrderOf } from '@runs/infrastructure/acl/warm-sandbox-order';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export class RunnersWarmSandboxKeeping implements WarmSandboxKeepingPort {
  constructor(private readonly sandboxes: WarmSandboxesPort) {}

  async kept(): Promise<readonly KeptWarmSandbox[]> {
    return (await this.sandboxes.kept()).map((each) => ({
      id: each.id,
      lineId: LineId.of(each.lineId),
      fingerprint: WarmFingerprint.of(each.fingerprint),
      placed: each.placed,
    }));
  }

  async lostSince(cutoff: Date): Promise<readonly LostWarmSandbox[]> {
    return (await this.sandboxes.lostSince(cutoff)).map((each) => ({
      lineId: LineId.of(each.lineId),
      fingerprint: WarmFingerprint.of(each.fingerprint),
    }));
  }

  request({ line, fingerprint }: WarmSandboxRequest, at: Date): Promise<void> {
    return this.sandboxes.request(warmSandboxOrderOf(line, fingerprint), at);
  }

  retire(sandboxId: string): Promise<void> {
    return this.sandboxes.retire(sandboxId);
  }
}
