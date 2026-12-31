import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import {
  proposalRowOf,
  toProposal,
} from '@memory/infrastructure/persistence/drizzle/mappers/memory-proposal.mapper';
import type { memoryProposal } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

type Row = typeof memoryProposal.$inferSelect;

const AT = new Date('2026-12-10T09:00:00Z');
const WRITTEN = {
  setId: MemorySetId.of('set_1'),
  name: MemoryName.of('queues'),
  folder: 'memory',
  repository: Repository.of('acme/handbook'),
  pullRequest: PullRequestUrl.of('https://github.com/acme/handbook/pull/1'),
};

const storedRow = (proposal: MemoryProposal): Row => {
  const row = proposalRowOf('proposals_1', proposal, 0);

  return {
    ...row,
    lineId: row.lineId ?? null,
    stationId: row.stationId ?? null,
    repository: row.repository ?? null,
    forgets: row.forgets ?? null,
    forgetReason: row.forgetReason ?? null,
    fromAnswer: row.fromAnswer ?? false,
    state: row.state ?? 'proposed',
    pullRequestRepository: row.pullRequestRepository ?? null,
    pullRequestUrl: row.pullRequestUrl ?? null,
    writtenSetId: row.writtenSetId ?? null,
    writtenName: row.writtenName ?? null,
    writtenFolder: row.writtenFolder ?? null,
    applied: row.applied ?? false,
    settledAt: row.settledAt ?? null,
    closedById: row.closedById ?? null,
    acceptedById: row.acceptedById ?? null,
    acceptedAt: row.acceptedAt ?? null,
    unwritable: row.unwritable ?? false,
  };
};

const remembering = () =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of('proposal_1'),
    body: MemoryBody.of('Uploads retry in the request.'),
    scope: MemoryScope.of({
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      repository: Repository.of('acme/api'),
      paths: [MemoryPath.of('src/uploads')],
    }),
    provenance: MemoryProvenance.of({
      taskId: TaskId.of('task_1'),
      runId: RunId.of('run_1'),
      steps: [2, 5],
      notes: [1],
    }),
    recordedAt: AT,
  });

const forgetting = () =>
  MemoryProposal.forgetting({
    id: MemoryProposalId.of('proposal_2'),
    forgotten: {
      key: MemoryKey.parse('delivery/queues'),
      body: MemoryBody.of('Queues drain oldest first.'),
      scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
    },
    reason: 'It is wrong now.',
    provenance: MemoryProvenance.of({
      taskId: TaskId.of('task_1'),
      runId: RunId.of('run_1'),
      steps: [3],
      notes: [],
    }),
    recordedAt: AT,
  });

const accepted = () => remembering().accepted(UserId.of('user_2'), AT);

const letGo = () =>
  forgetting().accepted(UserId.of('user_2'), AT).closed(AT, null);

// What the servers of 2026-12-26 ask of a row before they read it, copied: during a deploy they read what this version
// stores, and one row they cannot read stops the hourly check of every workspace.
const readable = (row: Row): boolean => {
  const written =
    row.writtenSetId !== null &&
    row.writtenName !== null &&
    row.pullRequestRepository !== null &&
    row.pullRequestUrl !== null;
  const acceptance = row.acceptedById !== null && row.acceptedAt !== null;

  switch (row.state) {
    case 'proposed':
      return row.acceptedById === null && row.acceptedAt === null;
    case 'accepted':
      return acceptance && !written;
    case 'opened':
      return written && acceptance;
    case 'merged':
      return written && row.settledAt !== null && acceptance;
    case 'closed':
      return row.settledAt !== null;
  }
};

describe('a stored memory proposal', () => {
  it('can be read by servers of the version before when the team changed or removed the memory first, as one closed with nothing left to do', () => {
    const row = storedRow(letGo());

    expect(readable(row)).toBe(true);
    expect(row).toMatchObject({
      state: 'closed',
      pullRequestUrl: null,
      applied: false,
      unwritable: false,
      closedById: null,
    });
    expect(readable({ ...row, state: 'merged', applied: true })).toBe(false);
  });

  it.each([
    ['waiting', () => remembering()],
    ['accepted', () => accepted()],
    [
      'accepted with no memory set to take it',
      () => accepted().unwritableAs(true),
    ],
    ['opened', () => accepted().opened(WRITTEN)],
    [
      'opened before its folder was noted',
      () => accepted().opened({ ...WRITTEN, folder: null }),
    ],
    ['merged', () => accepted().opened(WRITTEN).merged(AT)],
    ['merged and applied', () => accepted().opened(WRITTEN).applied(AT)],
    [
      'rejected by a person',
      () => remembering().closed(AT, UserId.of('user_1')),
    ],
    [
      'rejected by a person after it was accepted',
      () => accepted().closed(AT, UserId.of('user_1')),
    ],
    [
      'closed on the code host',
      () => accepted().opened(WRITTEN).closed(AT, null),
    ],
    ['forgetting a memory', () => forgetting()],
    ['forgetting a memory the team changed or removed first', () => letGo()],
  ])('reads back as it was saved when %s', (_, made) => {
    const proposal = made();

    expect(toProposal(storedRow(proposal))).toEqual(proposal);
  });

  it('is never read in a state without what that state needs', () => {
    const opened = storedRow(accepted().opened(WRITTEN));

    expect(() => toProposal({ ...opened, pullRequestUrl: null })).toThrow(
      'is opened without what that state needs',
    );
    expect(() =>
      toProposal({ ...opened, state: 'merged', settledAt: null }),
    ).toThrow('is merged without what that state needs');
    expect(() =>
      toProposal({
        ...storedRow(accepted()),
        state: 'merged',
        settledAt: AT,
        applied: true,
      }),
    ).toThrow('is merged without what that state needs');
    expect(() => toProposal({ ...opened, state: 'closed' })).toThrow(
      'is closed without what that state needs',
    );
    expect(() =>
      toProposal({ ...opened, acceptedById: null, acceptedAt: null }),
    ).toThrow('is opened without what that state needs');
    expect(() =>
      toProposal({ ...storedRow(accepted()), acceptedAt: null }),
    ).toThrow('is accepted without what that state needs');
  });

  it('is never read as accepted with a pull request it was written in', () => {
    expect(() =>
      toProposal({
        ...storedRow(accepted().opened(WRITTEN)),
        state: 'accepted',
      }),
    ).toThrow('is accepted with a pull request it was written in');
  });

  it('is never read as proposed with someone who accepted it', () => {
    expect(() =>
      toProposal({
        ...storedRow(remembering()),
        acceptedById: 'user_2',
        acceptedAt: AT,
      }),
    ).toThrow('is proposed with who accepted it');
  });
});
