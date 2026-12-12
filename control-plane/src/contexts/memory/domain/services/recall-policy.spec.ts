import {
  recallableBy,
  recordsRecall,
} from '@memory/domain/services/recall-policy';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const FROM = new Date('2026-12-01T00:00:00Z');
const UNTIL = new Date('2026-12-05T00:00:00Z');

const MEMORY = StandingMemory.of({
  revisionId: MemoryRevisionId.of('revision_1'),
  workspaceId: WorkspaceId.of('workspace_1'),
  setId: MemorySetId.of('set_1'),
  key: MemoryKey.parse('queues'),
  scope: MemoryScope.of({ teamId: TEAM }),
  body: MemoryBody.of('Queues drain oldest first.'),
  content: 'Queues drain oldest first.\n',
  digest: 'a'.repeat(64),
  stoodFrom: FROM,
  stoodUntil: UNTIL,
});

describe('recalling a memory', () => {
  it('recalls a memory of the run’s team that stood when the run looks', () => {
    expect(
      recallableBy(MEMORY, {
        teamId: TEAM,
        asOf: new Date('2026-12-03T00:00:00Z'),
      }),
    ).toBe(true);
  });

  it('recalls nothing of another team, nor a revision that did not stand then', () => {
    const at = new Date('2026-12-03T00:00:00Z');

    expect(
      recallableBy(MEMORY, { teamId: TeamId.of('team_2'), asOf: at }),
    ).toBe(false);
    expect(
      recallableBy(MEMORY, {
        teamId: TEAM,
        asOf: new Date('2026-11-30T00:00:00Z'),
      }),
    ).toBe(false);
    expect(recallableBy(MEMORY, { teamId: TEAM, asOf: UNTIL })).toBe(false);
    expect(recallableBy(MEMORY, { teamId: TEAM, asOf: null })).toBe(false);
  });

  it('records a recall only for a run that reads the present', () => {
    expect(recordsRecall({ teamId: TEAM, asOf: null })).toBe(true);
    expect(recordsRecall({ teamId: TEAM, asOf: FROM })).toBe(false);
  });
});
