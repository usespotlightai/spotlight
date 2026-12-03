import { toUpkeepProposal } from '@memory/infrastructure/persistence/drizzle/mappers/upkeep-proposal.mapper';
import type { memoryUpkeepProposal } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

type Row = typeof memoryUpkeepProposal.$inferSelect;

const AT = new Date('2026-12-01T09:00:00.000Z');

const NOT_DECIDED_WHEN = new InconsistentStateError(
  'memory upkeep proposal',
  'is decided without a decision, or pending with one',
);

const aRow = (over: Partial<Row> = {}): Row => ({
  upkeepId: 'upkeep_1',
  id: 'upkeep_proposal_1',
  position: 0,
  change: 'retire',
  finding: 'unused',
  memoryIds: ['memory_1'],
  body: null,
  reason: 'No run used it.',
  state: 'pending',
  decidedById: null,
  decidedAt: null,
  ...over,
});

describe('toUpkeepProposal', () => {
  it('reads an approved proposal with who approved it and when', () => {
    const proposal = toUpkeepProposal(
      aRow({ state: 'approved', decidedById: 'user_1', decidedAt: AT }),
    );

    expect(proposal.state).toBe('approved');
    expect(proposal.decision?.at).toEqual(AT);
  });

  it('rejects a decided proposal without a decision', () => {
    expect(() => toUpkeepProposal(aRow({ state: 'rejected' }))).toThrow(
      NOT_DECIDED_WHEN,
    );
  });

  it('rejects a pending proposal with a decision', () => {
    expect(() =>
      toUpkeepProposal(aRow({ decidedById: 'user_1', decidedAt: AT })),
    ).toThrow(NOT_DECIDED_WHEN);
  });

  it('rejects half a decision', () => {
    expect(() =>
      toUpkeepProposal(aRow({ state: 'rejected', decidedAt: AT })),
    ).toThrow(
      new InconsistentStateError(
        'memory upkeep proposal',
        'has half a decision',
      ),
    );
  });
});
