import { RetirementProposals } from '@memory/application/services/retirement-proposals.service';
import type { MemoryUpkeep } from '@memory/domain/aggregates/memory-upkeep.aggregate';
import { Memory } from '@memory/domain/aggregates/memory.aggregate';
import { MemoryUpkeepProposed } from '@memory/domain/events/memory-upkeep-proposed.event';
import type {
  LatestRetirement,
  MemoryUpkeepRepository,
} from '@memory/domain/repositories/memory-upkeep.repository';
import type { MemoryRepository } from '@memory/domain/repositories/memory.repository';
import type { UpkeepHistory } from '@memory/domain/services/held-back';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryDecision } from '@memory/domain/value-objects/memory-decision.vo';
import { MemoryHandle } from '@memory/domain/value-objects/memory-handle.vo';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemoryUpkeepId } from '@memory/domain/value-objects/memory-upkeep-id.vo';
import type { UpkeepFinding } from '@memory/domain/value-objects/upkeep-change';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const TEAM = TeamId.of('team_1');
const MEMORY_ID = MemoryId.of('memory_12');

const memory = (): Memory =>
  Memory.write({
    id: MEMORY_ID,
    handle: MemoryHandle.of(12),
    workspaceId: WorkspaceId.of('ws_1'),
    kind: 'preference',
    body: MemoryBody.of('Use pnpm, not npm.'),
    scope: MemoryScope.of({ teamId: TEAM }),
    provenance: null,
    by: MemoryDecision.of({ by: UserId.of('user_1'), at: NOW }),
  });

const RETIREMENT = {
  workspaceId: 'ws_1',
  teamId: 'team_1',
  memoryId: 'memory_12',
  reason: 'M-12 does not help runs at Implementation.',
};

const proposals = (
  input: {
    stored?: readonly Memory[];
    history?: readonly UpkeepHistory[];
    latest?: LatestRetirement | null;
  } = {},
) => {
  const added: MemoryUpkeep[] = [];
  const asked: {
    teamId: TeamId;
    memoryIds: readonly MemoryId[];
    finding: UpkeepFinding;
    inUpkeep: MemoryUpkeepId | null;
  }[] = [];
  let next = 0;
  const service = new RetirementProposals(
    partial<MemoryRepository>({
      findAllLocked: async (ids) =>
        (input.stored ?? [memory()]).filter((each) =>
          ids.some((id) => id.equals(each.id)),
        ),
    }),
    partial<MemoryUpkeepRepository>({
      historySince: async () => input.history ?? [],
      add: async (upkeep) => {
        added.push(upkeep);
      },
      latestRetirementsOf: async (teamId, memoryIds, finding) => {
        asked.push({ teamId, memoryIds, finding, inUpkeep: null });
        const { latest } = input;

        return new Map(
          latest ? memoryIds.map((each) => [each.value, latest] as const) : [],
        );
      },
      retirementIn: async (upkeepId, teamId, memoryId, finding) => {
        asked.push({
          teamId,
          memoryIds: [memoryId],
          finding,
          inUpkeep: upkeepId,
        });
        return input.latest ?? null;
      },
    }),
    { inTransaction: (work) => work() },
    {
      generate: () => {
        next += 1;
        return `id_${next}`;
      },
    },
    { now: () => NOW, sleep: async () => undefined },
  );

  return { service, added, asked };
};

describe('proposing to retire a memory with no effect', () => {
  it('opens one memory review holding the retirement, and names it', async () => {
    const { service, added } = proposals();

    expect(await service.propose(RETIREMENT)).toEqual({
      outcome: 'proposed',
      upkeepId: 'id_2',
    });
    expect(added).toHaveLength(1);
    expect(added[0].proposals).toMatchObject([
      {
        change: 'retire',
        finding: 'no-effect',
        memories: [MEMORY_ID],
        reason: 'M-12 does not help runs at Implementation.',
        state: 'pending',
      },
    ]);
  });

  it('tells the team of the review as a proposed change, not as a sweep', async () => {
    const { service, added } = proposals();

    await service.propose(RETIREMENT);

    expect(added[0].pullEvents()).toEqual([
      new MemoryUpkeepProposed(
        MemoryUpkeepId.of('id_2'),
        WorkspaceId.of('ws_1'),
        TEAM,
        1,
        0,
      ),
    ]);
  });

  it('refuses, and opens nothing, while a change to the memory waits or the team kept it', async () => {
    for (const [state, decidedAt] of [
      ['pending', null],
      ['rejected', new Date(NOW.getTime() - 10 * DAY)],
    ] as const) {
      const { service, added } = proposals({
        history: [
          {
            memoryIds: [MEMORY_ID],
            finding: 'no-effect',
            state,
            decidedAt,
          },
        ],
      });

      expect(await service.propose(RETIREMENT)).toMatchObject({
        outcome: 'refused',
      });
      expect(added).toEqual([]);
    }
  });

  it('refuses a memory the team no longer has', async () => {
    const { service } = proposals({ stored: [] });

    expect(await service.propose(RETIREMENT)).toEqual({
      outcome: 'refused',
      reason: 'the memory is no longer one of the team’s memories',
    });
  });
});

describe('the review of a retirement for no effect', () => {
  const OWNED = { teamId: 'team_1', memoryId: 'memory_12' };

  it('reads the latest retirement for no effect of every memory at once, or the one in a named memory review', async () => {
    const { service, asked } = proposals();
    const other = MemoryId.of('memory_13');

    expect(
      await service.latestReviewsOf('team_1', [MEMORY_ID.value, other.value]),
    ).toEqual(new Map());
    expect(await service.reviewIn(OWNED, 'upkeep_1')).toBeNull();
    expect(asked).toEqual([
      {
        teamId: TEAM,
        memoryIds: [MEMORY_ID, other],
        finding: 'no-effect',
        inUpkeep: null,
      },
      {
        teamId: TEAM,
        memoryIds: [MEMORY_ID],
        finding: 'no-effect',
        inUpkeep: MemoryUpkeepId.of('upkeep_1'),
      },
    ]);
  });

  it('gives an open, applied or lapsed review by its state', async () => {
    for (const state of ['pending', 'approved', 'applied', 'lapsed'] as const) {
      const { service } = proposals({
        latest: {
          state,
          decision:
            state === 'pending'
              ? null
              : MemoryDecision.of({ by: UserId.of('user_maya'), at: NOW }),
        },
      });

      expect(
        await service.latestReviewsOf('team_1', [MEMORY_ID.value]),
      ).toEqual(new Map([[MEMORY_ID.value, { state }]]));
    }
  });

  it('gives a rejection with who decided, when, and until when the memory review holds the memory', async () => {
    const { service } = proposals({
      latest: {
        state: 'rejected',
        decision: MemoryDecision.of({ by: UserId.of('user_maya'), at: NOW }),
      },
    });

    expect(await service.reviewIn(OWNED, 'upkeep_1')).toEqual({
      state: 'rejected',
      decidedAt: NOW,
      decidedBy: 'user_maya',
      heldUntil: new Date(NOW.getTime() + 90 * DAY),
    });
  });
});
