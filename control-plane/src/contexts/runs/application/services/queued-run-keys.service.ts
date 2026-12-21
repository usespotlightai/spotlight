import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Held = Map<string, Promise<readonly SecretName[]>>;

export class QueuedRunKeys {
  constructor(
    private readonly runs: RunRepository,
    private readonly harnessKeys: HeldHarnessKeys,
  ) {}

  /** A workspace took or dropped a harness key, so its queued runs wear the keys it holds now. A run that wore a dropped key waits no longer for a pool with egress, where the workspace has none (R11-P2-129). */
  async keyChanged(workspaceId: WorkspaceId, key: string): Promise<void> {
    const harnesses = this.harnessKeys.keyedBy(key);
    const held: Held = new Map();

    for (const run of await this.runs.queuedOnHarnesses(
      workspaceId,
      harnesses,
    )) {
      await this.keyed(run, held);
    }
  }

  private heldFor(run: Run, held: Held): Promise<readonly SecretName[]> {
    const reading =
      held.get(run.harness.value) ??
      this.harnessKeys.of(run.workspaceId, run.harness);

    held.set(run.harness.value, reading);

    return reading;
  }

  // A claim or a reservation that saved the run first already gave it the keys held then, and a run no longer waiting keeps its keys; the run read again shows which, against the keys read again.
  private async keyed(run: Run, held: Held, retrying = false): Promise<void> {
    const keyed = run.wearingHarnessKeys(await this.heldFor(run, held));

    if (keyed === run) {
      return;
    }

    try {
      await this.runs.save(keyed);
    } catch (error) {
      if (!(error instanceof RunVersionConflictError) || retrying) {
        throw error;
      }

      const current = await this.runs.findById(run.id);

      if (current) {
        await this.keyed(current, new Map(), true);
      }
    }
  }
}
