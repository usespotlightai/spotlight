import type { ExclusiveClaimLocksPort } from '@runs/application/ports/exclusive-claim-locks.port';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { RunClaims } from '@runs/application/services/run-claims.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  orderedFor,
  workingCopyKeyOf,
} from '@runs/domain/aggregates/run.fake-spec';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { WorkingCopyArchiveRepository } from '@runs/domain/repositories/working-copy-archive.repository';
import type { Claimant } from '@runs/domain/value-objects/claimant';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The harness keys the workspace holds; a spec that sets them puts them back.
let heldKeys: readonly string[] = [];

const NOW = new Date('2026-11-14T12:00:00.000Z');

const queued = (task: string, harness = 'claude-code') =>
  Run.enqueue({
    id: RunId.of(`run_of_${task}`),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of(harness),
    ...orderedFor.holdingTurn(task, 0),
    now: NOW,
    spec: RunSpec.of({
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'carry on with the task',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
    }),
  });

const avoiding = (keys: readonly WorkingCopyKey[]): Claimant => ({
  runner: RunnerId.of('pooled_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  harnesses: [HarnessId.of('claude-code')],
  offer: RunnerOffer.of(['linux']),
  claims: 'any',
  source: null,
  sandbox: { avoiding: keys },
});

const claimsOver = (
  waiting: readonly Run[],
  letsThrough: (run: Run) => boolean = () => true,
) => {
  const holds = {
    letsThrough: vi.fn(async (run: Run) => letsThrough(run)),
    unprobedBy: vi.fn(async () => {}),
  };
  const waits = {
    note: vi.fn(async () => {}),
    clear: vi.fn(async () => {}),
  };
  const logger = { warn: vi.fn() };
  const runs = {
    claimCandidates: vi.fn(async () => ({ waiting, leasedRequesters: [] })),
    save: vi.fn(async () => {}),
    leasedAmong: vi.fn(async () => []),
  };
  const claims = new RunClaims(
    partial<RunRepository>(runs),
    partial<TelemetryPort>({ measure: vi.fn() }),
    { linkActiveSpanTo: vi.fn() },
    partial<ExclusiveClaimLocksPort>({
      claimingFor: <T>(_requester: unknown, claim: () => Promise<T>) => claim(),
    }),
    partial<WorkingCopyArchiveRepository>({
      completedKeysAmong: vi.fn(async () => []),
    }),
    waits,
    partial<HarnessHolds>(holds),
    partial<LoggerPort>(logger),
    partial<HeldHarnessKeys>({
      of: async () => heldKeys.map((each) => SecretName.of(each)),
    }),
  );

  return { claims, runs, waits, logger, holds };
};

describe('RunClaims', () => {
  afterEach(() => {
    heldKeys = [];
  });

  it('claims a run wearing the harness keys its workspace holds now, not those it held when it was queued (R11-P2-129)', async () => {
    const { claims } = claimsOver([queued('task_1')]);
    heldKeys = ['CLAUDE_CODE_OAUTH_TOKEN'];

    const claimed = await claims.next(avoiding([]), NOW);

    expect(claimed?.spec.harnessKeys.map((each) => each.value)).toEqual([
      'CLAUDE_CODE_OAUTH_TOKEN',
    ]);
    expect(claimed?.injectsSecrets).toBe(true);
  });

  it('forgets why a run waited once it claims the run', async () => {
    const { claims, waits } = claimsOver([queued('task_1')]);

    const claimed = await claims.next(avoiding([]), NOW);

    expect(claimed).not.toBeNull();
    expect(waits.clear).toHaveBeenCalledExactlyOnceWith(claimed?.id);
  });

  it('passes over a run a usage-limit hold does not let through (R11-P3-4)', async () => {
    const { claims } = claimsOver(
      [queued('task_1'), queued('task_2')],
      (run) => run.requester.id !== 'task_1',
    );

    const claimed = await claims.next(avoiding([]), NOW);

    expect(claimed?.requester.id).toBe('task_2');
  });

  it('frees the hold for the next run when the run it let through was claimed elsewhere (R11-P3-4)', async () => {
    const { claims, runs, holds } = claimsOver([queued('task_1')]);
    runs.save.mockRejectedValue(new RunVersionConflictError('run_1'));

    await expect(claims.next(avoiding([]), NOW)).resolves.toBeNull();
    expect(holds.unprobedBy).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      avoiding([]).runner,
      expect.any(Date),
    );
  });

  it('keeps the claim when forgetting the wait fails, and says so', async () => {
    const { claims, waits, logger } = claimsOver([queued('task_1')]);
    waits.clear.mockRejectedValue(new Error('database went away'));

    await expect(claims.next(avoiding([]), NOW)).resolves.not.toBeNull();
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('sees a queued run the claimant would take, and claims nothing', async () => {
    const { claims, runs } = claimsOver([queued('task_1')]);

    expect(await claims.waitsFor(avoiding([]), NOW)).toBe(true);
    expect(runs.save).not.toHaveBeenCalled();
  });

  it('sees no waiting run when every queued run is avoided or needs another harness', async () => {
    const avoided = queued('task_1');
    const { claims } = claimsOver([avoided, queued('task_2', 'codex')]);

    expect(
      await claims.waitsFor(avoiding([workingCopyKeyOf(avoided)]), NOW),
    ).toBe(false);
  });
});
