import { PlannedMemoryReader } from '@memory/application/services/planned-memory-reader.service';
import { MemorySetCompiler } from '@memory/infrastructure/compilers/memory-set.compile';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const reader = new PlannedMemoryReader(
  new MemorySetCompiler(new Sha256ContentHash()),
  { ofTeam: async () => [] },
  { now: () => new Date('2026-12-05T00:00:00Z'), sleep: async () => {} },
);

const leased = (
  plannedMemories: readonly { line: null; station: null; files: null }[],
) => ({
  id: RunId.of('run_1'),
  workspaceId: WorkspaceId.of('workspace_1'),
  taskId: null,
  asOf: null,
  isolated: false,
  trial: true,
  plannedMemories,
  teamId: TeamId.of('team_1'),
  lineId: null,
  stationId: null,
  repositories: [],
});

describe('PlannedMemoryReader', () => {
  it('names each planned file apply would refuse at its place in the check', () => {
    expect(
      reader
        .problemsIn([
          { line: null, station: null, files: { style: 'Short names.\n' } },
          { line: 'delivery', station: null, files: { retries: '' } },
        ])
        .map((each) => each.field.rendered),
    ).toEqual(['changed.memories[1].files.retries']);
  });

  it('reads the memory sets a run replays as planned, and none when it replays none', async () => {
    expect((await reader.ofRun(leased([]))).isEmpty).toBe(true);
    expect(
      (await reader.ofRun(leased([{ line: null, station: null, files: null }])))
        .isEmpty,
    ).toBe(false);
  });
});
