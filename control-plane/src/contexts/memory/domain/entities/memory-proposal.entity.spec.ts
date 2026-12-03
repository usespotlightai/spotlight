import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryDecision } from '@memory/domain/value-objects/memory-decision.vo';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-21T10:00:00.000Z');
const DECIDED = MemoryDecision.of({ by: UserId.of('user_ada'), at: NOW });

const stored = (
  state: 'proposed' | 'approved' | 'lapsed',
  retires: { memory: MemoryId; reason: string } | null,
) =>
  MemoryProposal.rehydrate({
    id: MemoryId.of('memory_forget'),
    kind: 'preference',
    body: MemoryBody.of('Name branches after the ticket.'),
    scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
    provenance: MemoryProvenance.of({
      taskId: TaskId.of('task_1'),
      runId: RunId.of('run_1'),
      steps: [],
      notes: [1],
    }),
    source: 'run',
    supersedes: null,
    retires,
    recordedAt: NOW,
    stage:
      state === 'proposed'
        ? { kind: state }
        : { kind: state, decision: DECIDED },
  });

describe('MemoryProposal', () => {
  const RETIRES = { memory: MemoryId.of('memory_old'), reason: 'Gone.' };

  it('proposes what a person noted as a correction, citing their notes', () => {
    const proposal = MemoryProposal.citing({
      id: MemoryId.of('memory_noted'),
      body: MemoryBody.of('Name branches after the ticket.'),
      scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
      taskId: TaskId.of('task_1'),
      runId: RunId.of('run_1'),
      cites: { from: 'person', notes: [2, 1] },
      recordedAt: NOW,
    });

    expect(proposal.kind).toBe('correction');
    expect(proposal.source).toBe('person');
    expect(proposal.provenance.notes).toEqual([1, 2]);
    expect(proposal.provenance.steps).toEqual([]);
    expect(proposal.proposed).toBe(true);
    expect(proposal.supersedes).toBeNull();
  });

  it('proposes what runs kept finding out as an environment fact, citing their steps', () => {
    const proposal = MemoryProposal.citing({
      id: MemoryId.of('memory_found'),
      body: MemoryBody.of('The schema lives in drizzle/schema.ts.'),
      scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
      taskId: TaskId.of('task_1'),
      runId: RunId.of('run_1'),
      cites: { from: 'run', steps: [4, 3] },
      recordedAt: NOW,
    });

    expect(proposal.kind).toBe('environment');
    expect(proposal.source).toBe('run');
    expect(proposal.provenance.steps).toEqual([3, 4]);
    expect(proposal.provenance.notes).toEqual([]);
    expect(proposal.proposed).toBe(true);
    expect(proposal.supersedes).toBeNull();
  });

  it('refuses a proposal that cites nothing', () => {
    expect(() =>
      MemoryProposal.citing({
        id: MemoryId.of('memory_empty'),
        body: MemoryBody.of('The schema lives in drizzle/schema.ts.'),
        scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
        taskId: TaskId.of('task_1'),
        runId: RunId.of('run_1'),
        cites: { from: 'run', steps: [] },
        recordedAt: NOW,
      }),
    ).toThrow(InvalidMemoryError);
  });

  it('can be edited only while proposed, and never when it retires a memory', () => {
    expect(stored('proposed', null).editable).toBe(true);
    expect(stored('approved', null).editable).toBe(false);
    expect(stored('proposed', RETIRES).editable).toBe(false);
  });

  it('names the memory it retires when that memory is no longer active', () => {
    expect(stored('proposed', RETIRES).inactiveIn([])).toEqual(['memory_old']);
    expect(stored('proposed', null).inactiveIn([])).toEqual([]);
  });

  it('is compared with the memories while it is proposed and retires nothing', () => {
    expect(stored('proposed', null).comparable).toBe(true);
    expect(stored('proposed', RETIRES).comparable).toBe(false);
    expect(stored('approved', null).comparable).toBe(false);
  });

  it('lapses an approved retirement and keeps who approved it', () => {
    const lapsed = stored('approved', RETIRES).lapse();

    expect(lapsed.state).toBe('lapsed');
    expect(lapsed.decision?.equals(DECIDED)).toBe(true);
  });

  it('lapses nothing but an approved retirement', () => {
    expect(() => stored('approved', null).lapse()).toThrow(
      InconsistentStateError,
    );
  });

  it('refuses a stored lapsed proposal that retires nothing', () => {
    expect(() => stored('lapsed', null)).toThrow(InconsistentStateError);
  });
});
