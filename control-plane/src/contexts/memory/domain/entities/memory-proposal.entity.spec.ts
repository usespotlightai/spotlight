import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryAlreadyDecidedError } from '@memory/domain/exceptions/memory-already-decided.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-10T09:00:00Z');
const SCOPE = MemoryScope.of({ teamId: TeamId.of('team_1') });
const PROVENANCE = MemoryProvenance.of({
  taskId: TaskId.of('task_1'),
  runId: RunId.of('run_1'),
  steps: [2],
  notes: [],
});
const WRITTEN = {
  setId: MemorySetId.of('set_1'),
  name: MemoryName.of('queues'),
  repository: Repository.of('acme/handbook'),
  pullRequest: PullRequestUrl.of('https://github.com/acme/handbook/pull/1'),
};

const proposed = () =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of('proposal_1'),
    body: MemoryBody.of('Queues drain oldest first.'),
    scope: SCOPE,
    provenance: PROVENANCE,
    recordedAt: AT,
  });

describe('a memory proposal', () => {
  it('opens in a pull request, and merges or closes there', () => {
    const opened = proposed().opened(WRITTEN);

    expect(opened.state).toBe('opened');
    expect(opened.inPullRequest(WRITTEN.pullRequest)).toBe(true);
    expect(opened.writtenTo(WRITTEN.setId, WRITTEN.name)).toBe(true);
    expect(opened.merged(AT).state).toBe('merged');
    expect(opened.closed(AT, null).settledAt).toEqual(AT);
  });

  it('goes back to wait once its pull request no longer holds it, keeping no pull request', () => {
    const withdrawn = proposed().opened(WRITTEN).withdrawn();

    expect(withdrawn.state).toBe('proposed');
    expect(withdrawn.written).toBeNull();
    expect(withdrawn.inPullRequest(WRITTEN.pullRequest)).toBe(false);
  });

  it('is rejected by a person while it waits or is open, and decided only once', () => {
    const rejected = proposed().closed(AT, UserId.of('user_1'));

    expect(rejected.state).toBe('closed');
    expect(() => rejected.closed(AT, null)).toThrow(MemoryAlreadyDecidedError);
    expect(() => rejected.opened(WRITTEN)).toThrow(MemoryAlreadyDecidedError);
    expect(() => proposed().merged(AT)).toThrow(MemoryAlreadyDecidedError);
    expect(() => proposed().withdrawn()).toThrow(MemoryAlreadyDecidedError);
  });

  it('forgets a memory only for a reason of at most 500 characters', () => {
    const forgetting = (reason: string) =>
      MemoryProposal.forgetting({
        id: MemoryProposalId.of('proposal_2'),
        forgotten: {
          key: MemoryKey.parse('queues'),
          body: MemoryBody.of('Queues drain oldest first.'),
          scope: SCOPE,
        },
        reason,
        provenance: PROVENANCE,
        recordedAt: AT,
      });

    expect(forgetting('  It is wrong now.  ').forgets?.reason).toBe(
      'It is wrong now.',
    );
    expect(() => forgetting('   ')).toThrow('says why to forget');
    expect(() => forgetting('x'.repeat(501))).toThrow('says why to forget');
  });
});
