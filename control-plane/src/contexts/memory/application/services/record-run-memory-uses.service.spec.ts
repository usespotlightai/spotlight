import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { WorkPort } from '@memory/application/ports/work.port';
import type { RecordMemoryUses } from '@memory/application/services/record-memory-uses.service';
import { RecordRunMemoryUses } from '@memory/application/services/record-run-memory-uses.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const RUN = {
  id: RunId.of('run_1'),
  workspaceId: WorkspaceId.of('workspace_1'),
  taskId: null,
};

describe('RecordRunMemoryUses', () => {
  it('counts nothing a replay run read, so replays never add to a memory’s runs', async () => {
    const recorded: string[] = [];
    const uses = new RecordRunMemoryUses(
      partial<RecordMemoryUses>({
        recorded: async (_run, via) => {
          recorded.push(via);
        },
      }),
      partial<WorkPort>({
        run: async () => ({
          ...RUN,
          briefed: [],
          omitted: [],
          trial: true,
          startedAt: null,
        }),
        contextOfRun: async () => ({
          teamId: TeamId.of('team_1'),
          lineId: null,
          stationId: null,
          repositories: [],
        }),
        memoryFilesRead: async () => ['.spotlight/memory/style.md'],
      }),
      partial<StandingMemoriesPort>({ withKeys: async () => [] }),
    );

    await uses.runEnded(RUN, false);

    expect(recorded).toEqual([]);
  });

  it('books each file a run read against the revision laid out when the run started, not one an apply brought in since', async () => {
    const started = new Date('2026-12-01T09:00:00.000Z');
    const asked: (Date | null)[] = [];
    const uses = new RecordRunMemoryUses(
      partial<RecordMemoryUses>({ recorded: async () => {} }),
      partial<WorkPort>({
        run: async () => ({
          ...RUN,
          briefed: [],
          omitted: [],
          trial: false,
          startedAt: started,
        }),
        contextOfRun: async () => ({
          teamId: TeamId.of('team_1'),
          lineId: null,
          stationId: null,
          repositories: [],
        }),
        memoryFilesRead: async () => ['.spotlight/memory/style.md'],
      }),
      partial<StandingMemoriesPort>({
        withKeys: async (_team, _keys, asOf) => {
          asked.push(asOf);
          return [];
        },
      }),
    );

    await uses.runEnded(RUN, false);

    expect(asked).toEqual([started]);
  });
});
