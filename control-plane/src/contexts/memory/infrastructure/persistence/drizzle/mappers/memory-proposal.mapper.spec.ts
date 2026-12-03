import { toProposal } from '@memory/infrastructure/persistence/drizzle/mappers/memory-proposal.mapper';
import type { memoryProposal } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

type Row = typeof memoryProposal.$inferSelect;

const AT = new Date('2026-12-01T09:00:00.000Z');

const NOT_DECIDED_WHEN = new InconsistentStateError(
  'memory proposal',
  'is decided without saying who decided it and when, or says so while still proposed',
);

const aRow = (over: Partial<Row> = {}): Row => ({
  id: 'memory_1',
  setId: 'set_1',
  position: 0,
  kind: 'rationale',
  body: 'We keep the queue small.',
  teamId: 'team_1',
  lineId: null,
  stationId: null,
  repository: null,
  paths: [],
  taskId: 'task_1',
  runId: 'run_1',
  steps: [1],
  notes: [],
  source: 'run',
  supersedes: null,
  retires: null,
  retireReason: null,
  recordedAt: AT,
  state: 'proposed',
  decidedById: null,
  decidedAt: null,
  ...over,
});

describe('toProposal', () => {
  it('reads an approved proposal with who approved it and when', () => {
    const proposal = toProposal(
      aRow({ state: 'approved', decidedById: 'user_1', decidedAt: AT }),
    );

    expect(proposal.state).toBe('approved');
    expect(proposal.decision?.at).toEqual(AT);
  });

  it('rejects a decided proposal without a decision', () => {
    expect(() => toProposal(aRow({ state: 'rejected' }))).toThrow(
      NOT_DECIDED_WHEN,
    );
  });

  it('rejects a decided proposal with half a decision', () => {
    expect(() =>
      toProposal(aRow({ state: 'rejected', decidedById: 'user_1' })),
    ).toThrow(NOT_DECIDED_WHEN);
  });

  it('rejects a proposed proposal with a decision', () => {
    expect(() =>
      toProposal(aRow({ decidedById: 'user_1', decidedAt: AT })),
    ).toThrow(NOT_DECIDED_WHEN);
  });
});
