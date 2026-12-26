import { commitSha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import { Work } from '@change-review/infrastructure/acl/work.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type {
  RunLookup,
  WorkRunLookupPort,
} from '@work/application/ports/work-run-lookup.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';
import { describe, expect, it } from 'vitest';

describe('Work, as change review reads it', () => {
  it('checks and reviews a run on any runner with its labels, wherever its working copies live', async () => {
    const work = new Work(
      partial<WorkRunLookupPort>({
        run: async () =>
          partial<RunLookup>({
            check: 'npm test',
            setups: new Map(),
            placement: RunnerPlacement.of(['gpu']).keeping(
              WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-eu')),
            ),
          }),
      }),
      partial<WorkTaskLookupPort>({}),
    );

    const run = await work.run(RunId.of('run_1'));

    expect(run?.placement.workingCopies.isAny).toBe(true);
    expect(run?.checking?.placement.workingCopies.isAny).toBe(true);
    expect(run?.placement.requiredLabels).toEqual(['gpu']);
  });

  it('knows the commits of a run’s latest turn, but not one that GitHub cannot name', async () => {
    const startedAt = new Date('2026-12-26T09:00:00.000Z');
    const work = new Work(
      partial<WorkRunLookupPort>({
        latestTurnOf: async (runId) =>
          runId.value === 'run_1'
            ? {
                startedAt,
                began: [{ path: 'web', commit: 'a'.repeat(40) }],
                ended: [{ path: 'web', commit: 'b'.repeat(64) }],
              }
            : null,
      }),
      partial<WorkTaskLookupPort>({}),
    );

    expect(await work.commitsOfTurn(RunId.of('run_1'))).toEqual({
      startedAt,
      started: [{ folder: 'web', commit: commitSha('a') }],
      ended: [{ folder: 'web', commit: null }],
    });
    expect(await work.commitsOfTurn(RunId.of('run_gone'))).toBeNull();
  });
});
