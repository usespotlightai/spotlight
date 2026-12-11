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

const ACCEPTER = UserId.of('user_1');
const ACCEPTANCE = { by: ACCEPTER, at: AT };

const proposed = () =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of('proposal_1'),
    body: MemoryBody.of('Queues drain oldest first.'),
    scope: SCOPE,
    provenance: PROVENANCE,
    recordedAt: AT,
  });

const accepted = () => proposed().accepted(ACCEPTER, AT);

describe('a memory proposal', () => {
  it('waits for a person, with no acceptance and nothing to write', () => {
    const waiting = proposed();

    expect(waiting.state).toBe('proposed');
    expect(waiting.undecided).toBe(true);
    expect(waiting.toWrite).toBe(false);
    expect(waiting.acceptance).toBeNull();
    expect(waiting.pending).toBe(true);
  });

  it('is accepted once by a person, and only then waits to be written', () => {
    const once = accepted();

    expect(once.state).toBe('accepted');
    expect(once.acceptance).toEqual(ACCEPTANCE);
    expect(once.undecided).toBe(false);
    expect(once.toWrite).toBe(true);
    expect(once.written).toBeNull();
    expect(() => once.accepted(ACCEPTER, AT)).toThrow(
      MemoryAlreadyDecidedError,
    );
    expect(() => once.opened(WRITTEN).accepted(ACCEPTER, AT)).toThrow(
      MemoryAlreadyDecidedError,
    );
  });

  it('opens in a pull request only once accepted', () => {
    expect(() => proposed().opened(WRITTEN)).toThrow(MemoryAlreadyDecidedError);
  });

  it('opens in a pull request, and merges or closes there, keeping who accepted it', () => {
    const opened = accepted().opened(WRITTEN);

    expect(opened.state).toBe('opened');
    expect(opened.inPullRequest(WRITTEN.pullRequest)).toBe(true);
    expect(opened.writtenTo(WRITTEN.setId, WRITTEN.name)).toBe(true);
    expect(opened.acceptance).toEqual(ACCEPTANCE);
    expect(opened.merged(AT).state).toBe('merged');
    expect(opened.merged(AT).acceptance).toEqual(ACCEPTANCE);
    expect(opened.closed(AT, null).settledAt).toEqual(AT);
    expect(opened.closed(AT, null).acceptance).toEqual(ACCEPTANCE);
  });

  it('goes back to accepted once its pull request no longer holds it, keeping who accepted it and no pull request', () => {
    const withdrawn = accepted().opened(WRITTEN).withdrawn();

    expect(withdrawn.state).toBe('accepted');
    expect(withdrawn.acceptance).toEqual(ACCEPTANCE);
    expect(withdrawn.written).toBeNull();
    expect(withdrawn.inPullRequest(WRITTEN.pullRequest)).toBe(false);
  });

  it('is dismissed by a person while proposed, accepted or open, and decided only once', () => {
    const dismissed = proposed().closed(AT, UserId.of('user_2'));

    expect(dismissed.state).toBe('closed');
    expect(dismissed.acceptance).toBeNull();
    expect(accepted().closed(AT, UserId.of('user_2')).acceptance).toEqual(
      ACCEPTANCE,
    );
    expect(() => dismissed.closed(AT, null)).toThrow(MemoryAlreadyDecidedError);
    expect(() => dismissed.accepted(ACCEPTER, AT)).toThrow(
      MemoryAlreadyDecidedError,
    );
    expect(() => dismissed.opened(WRITTEN)).toThrow(MemoryAlreadyDecidedError);
    expect(() => accepted().merged(AT)).toThrow(MemoryAlreadyDecidedError);
    expect(() => accepted().withdrawn()).toThrow(MemoryAlreadyDecidedError);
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
