import { Memory } from '@memory/domain/aggregates/memory.aggregate';
import { HeldBack } from '@memory/domain/services/held-back';
import { outcomeRetirementOf } from '@memory/domain/services/outcome-retirement';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryDecision } from '@memory/domain/value-objects/memory-decision.vo';
import { MemoryHandle } from '@memory/domain/value-objects/memory-handle.vo';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { UpkeepProposalId } from '@memory/domain/value-objects/upkeep-proposal-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const TEAM = TeamId.of('team_1');
const MEMORY_ID = MemoryId.of('memory_12');
const DECISION = MemoryDecision.of({ by: UserId.of('user_1'), at: NOW });

const memory = (teamId = TEAM): Memory =>
  Memory.write({
    id: MEMORY_ID,
    handle: MemoryHandle.of(12),
    workspaceId: WorkspaceId.of('ws_1'),
    kind: 'preference',
    body: MemoryBody.of('Use pnpm, not npm.'),
    scope: MemoryScope.of({ teamId }),
    provenance: null,
    by: DECISION,
  });

const proposed = (
  change: { memory?: Memory | null; heldBack?: HeldBack } = {},
) =>
  outcomeRetirementOf({
    id: UpkeepProposalId.of('p_1'),
    memoryId: MEMORY_ID,
    memory: change.memory === undefined ? memory() : change.memory,
    teamId: TEAM,
    heldBack: change.heldBack ?? HeldBack.none(),
    reason: 'Runs with it end no better than runs without it.',
  });

describe('retiring a memory for the outcome of the runs it reached', () => {
  it('proposes retiring one active memory of the team, for having no effect, with the evidence as its reason', () => {
    const proposal = proposed();

    expect(proposal).toMatchObject({
      change: 'retire',
      finding: 'no-effect',
      memories: [MEMORY_ID],
      body: null,
      reason: 'Runs with it end no better than runs without it.',
      state: 'pending',
    });
  });

  it('refuses a memory that is gone or belongs to another team', () => {
    expect(proposed({ memory: null })).toBe('unknown');
    expect(proposed({ memory: memory(TeamId.of('team_2')) })).toBe('unknown');
  });

  it('refuses a memory that is already retired', () => {
    expect(
      proposed({
        memory: memory().retire({
          by: UserId.of('user_1'),
          reason: 'Old.',
          at: NOW,
        }),
      }),
    ).toBe('retired');
  });

  it('refuses a memory with a change that already waits for the team', () => {
    expect(
      proposed({ heldBack: HeldBack.of({ open: [MEMORY_ID], rejected: [] }) }),
    ).toBe('under-review');
  });

  it('refuses a memory the team kept against this finding in the last 90 days, but not against another one', () => {
    const history = (finding: 'no-effect' | 'unused', daysAgo: number) =>
      HeldBack.from(
        [
          {
            memoryIds: [MEMORY_ID],
            finding,
            state: 'rejected',
            decidedAt: new Date(NOW.getTime() - daysAgo * DAY),
          },
        ],
        NOW,
      );

    expect(proposed({ heldBack: history('no-effect', 10) })).toBe('dismissed');
    expect(typeof proposed({ heldBack: history('unused', 10) })).toBe('object');
    expect(typeof proposed({ heldBack: history('no-effect', 91) })).toBe(
      'object',
    );
  });
});
