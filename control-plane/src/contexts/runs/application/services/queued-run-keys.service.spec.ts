import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { QueuedRunKeys } from '@runs/application/services/queued-run-keys.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const KEY = 'CLAUDE_CODE_OAUTH_TOKEN';

const NOW = new Date('2026-12-21T12:00:00.000Z');

const queuedRun = (id: string, keys: readonly string[] = []): Run => {
  const run = Run.enqueue({
    id: RunId.of(id),
    workspaceId: WORKSPACE,
    harness: HarnessId.of('claude-code'),
    ...orderedFor.holdingTurn(id),
    placement: RunnerPlacement.anywhere(),
    spec: RunSpec.of({
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
    }).wearingHarnessKeys(keys.map((each) => SecretName.of(each))),
  });

  run.pullEvents();

  return run;
};

const keying = (
  queued: readonly Run[],
  held: readonly string[],
  repository: Partial<RunRepository> = {},
) => {
  const saved: Run[] = [];
  const asked = vi.fn(async () => queued);
  const of = vi.fn(async () => held.map((each) => SecretName.of(each)));

  return {
    saved,
    asked,
    of,
    keys: new QueuedRunKeys(
      partial<RunRepository>({
        queuedOnHarnesses: asked,
        save: async (run) => {
          saved.push(run);
        },
        ...repository,
      }),
      partial<HeldHarnessKeys>({
        keyedBy: (key) => (key === KEY ? [HarnessId.of('claude-code')] : []),
        of,
      }),
    ),
  };
};

describe('QueuedRunKeys', () => {
  it('drops a harness key the workspace deleted from its queued runs, so a runner with no egress may take them (R11-P2-129)', async () => {
    const { keys, saved, asked } = keying([queuedRun('run_1', [KEY])], []);

    await keys.keyChanged(WORKSPACE, KEY);

    expect(asked).toHaveBeenCalledWith(WORKSPACE, [
      HarnessId.of('claude-code'),
    ]);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.spec.harnessKeys).toEqual([]);
    expect(saved[0]?.injectsSecrets).toBe(false);
  });

  it('puts a harness key the workspace took on its queued runs', async () => {
    const { keys, saved } = keying([queuedRun('run_1')], [KEY]);

    await keys.keyChanged(WORKSPACE, KEY);

    expect(saved[0]?.spec.harnessKeys.map((each) => each.value)).toEqual([KEY]);
  });

  it('saves no run that wears the keys held already, and reads them once for each harness', async () => {
    const { keys, saved, of } = keying(
      [queuedRun('run_1', [KEY]), queuedRun('run_2', [KEY])],
      [KEY],
    );

    await keys.keyChanged(WORKSPACE, KEY);

    expect(saved).toEqual([]);
    expect(of).toHaveBeenCalledTimes(1);
  });

  it('keys the run as it is now when another save took it first', async () => {
    const stale = queuedRun('run_1', [KEY]);
    const saved: Run[] = [];
    let tries = 0;
    const { keys } = keying([stale], [], {
      save: async (run) => {
        tries += 1;
        if (tries === 1) {
          throw new RunVersionConflictError(run.id.value);
        }
        saved.push(run);
      },
      findById: async () => queuedRun('run_1', [KEY]),
    });

    await keys.keyChanged(WORKSPACE, KEY);

    expect(saved).toHaveLength(1);
    expect(saved[0]?.injectsSecrets).toBe(false);
  });

  it('leaves a run a runner claimed before it could be keyed again with the keys it was claimed with', async () => {
    const stale = queuedRun('run_1', [KEY]);
    const claimed = stale.claim(claimer(RunnerId.of('runner_1')), NOW);
    const save = vi.fn(async (run: Run) => {
      throw new RunVersionConflictError(run.id.value);
    });
    const { keys } = keying([stale], [], {
      save,
      findById: async () => claimed,
    });

    await keys.keyChanged(WORKSPACE, KEY);

    expect(save).toHaveBeenCalledTimes(1);
  });

  it('asks for no runs when no harness takes the secret as its key', async () => {
    const { keys, asked, saved } = keying([], []);

    await keys.keyChanged(WORKSPACE, 'LINEAR_API_KEY');

    expect(asked).toHaveBeenCalledWith(WORKSPACE, []);
    expect(saved).toEqual([]);
  });
});
