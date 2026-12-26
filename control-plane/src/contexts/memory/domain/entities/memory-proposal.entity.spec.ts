import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryAlreadyDecidedError } from '@memory/domain/exceptions/memory-already-decided.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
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
  folder: 'memory',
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

const forgetting = () =>
  MemoryProposal.forgetting({
    id: MemoryProposalId.of('proposal_2'),
    forgotten: {
      key: MemoryKey.parse('queues'),
      body: MemoryBody.of('Queues drain oldest first.'),
      scope: SCOPE,
    },
    reason: 'The queue was removed.',
    provenance: PROVENANCE,
    recordedAt: AT,
  }).accepted(ACCEPTER, AT);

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
    expect(opened.writtenIn({ id: WRITTEN.setId, source: null })).toBe(true);
    expect(opened.acceptance).toEqual(ACCEPTANCE);
    expect(opened.merged(AT).state).toBe('merged');
    expect(opened.merged(AT).acceptance).toEqual(ACCEPTANCE);
    expect(opened.closed(AT, null).settledAt).toEqual(AT);
    expect(opened.closed(AT, null).acceptance).toEqual(ACCEPTANCE);
  });

  it('keeps its name from when it is written until an apply brings it in, also once merged', () => {
    const opened = accepted().opened(WRITTEN);
    const merged = opened.merged(AT);
    const applied = merged.applied(new Date('2026-12-11T09:00:00Z'));

    expect(accepted().reservesName).toBe(false);
    expect(opened.reservesName).toBe(true);
    expect(merged.reservesName).toBe(true);
    expect(applied.reservesName).toBe(false);
    expect(applied.state).toBe('merged');
    expect(applied.settledAt).toEqual(AT);
    expect(opened.applied(AT).awaitsApply).toBe(false);
    expect(opened.closed(AT, null).reservesName).toBe(false);
    expect(() => accepted().applied(AT)).toThrow(MemoryAlreadyDecidedError);
  });

  it('keeps no name once merged when it forgets, though it waits for its apply', () => {
    const merged = forgetting().opened(WRITTEN).merged(AT);

    expect(merged.awaitsApply).toBe(true);
    expect(merged.reservesName).toBe(false);
  });

  it('knows that the team was first only for one to forget that nobody closed, in no pull request', () => {
    expect(forgetting().closed(AT, null).teamWasFirst).toBe(true);
    expect(forgetting().closed(AT, ACCEPTER).teamWasFirst).toBe(false);
    expect(forgetting().opened(WRITTEN).closed(AT, null).teamWasFirst).toBe(
      false,
    );
    expect(accepted().closed(AT, null).teamWasFirst).toBe(false);
    expect(forgetting().teamWasFirst).toBe(false);
  });

  it('says why it is settled, and whether the team changed or removed the memory by whether it still stood', () => {
    const endings = (proposal: MemoryProposal) => [
      proposal.endingWhen(true),
      proposal.endingWhen(false),
    ];
    const both = (ending: string | null) => [ending, ending];
    const opened = forgetting().opened(WRITTEN);

    expect(endings(proposed())).toEqual(both(null));
    expect(endings(accepted())).toEqual(both(null));
    expect(endings(opened)).toEqual(both(null));
    expect(endings(opened.merged(AT))).toEqual(both('merged'));
    expect(endings(opened.closed(AT, null))).toEqual(both('closed'));
    expect(endings(forgetting().closed(AT, ACCEPTER))).toEqual(
      both('dismissed'),
    );
    expect(endings(forgetting().closed(AT, null))).toEqual([
      'changed_by_team',
      'removed_by_team',
    ]);
    expect(endings(proposed().closed(AT, null))).toEqual(both('closed'));
    expect(endings(accepted().closed(AT, null))).toEqual(both('closed'));
  });

  it('is written in any memory set that sends its folder, and in no other', () => {
    const opened = accepted().opened(WRITTEN);
    const other = MemorySetId.of('set_2');
    const sends = (repository: string, path: string) =>
      opened.writtenIn({
        id: other,
        source: MemorySetSource.of({ repository, path }),
      });

    expect(sends('Acme/Handbook', 'memory')).toBe(true);
    expect(sends('acme/handbook', 'memory/delivery')).toBe(false);
    expect(sends('acme/api', 'memory')).toBe(false);
    expect(opened.writtenIn({ id: other, source: null })).toBe(false);
  });

  it('is no longer written in its own memory set once that set sends another folder', () => {
    const opened = accepted().opened(WRITTEN);
    const sends = (repository: string, path: string) =>
      opened.writtenIn({
        id: WRITTEN.setId,
        source: MemorySetSource.of({ repository, path }),
      });

    expect(sends('acme/handbook', 'memory')).toBe(true);
    expect(sends('acme/handbook', 'memory/delivery')).toBe(false);
    expect(sends('acme/api', 'memory')).toBe(false);
  });

  it('goes by its memory set and its repository when its folder was not noted', () => {
    const opened = accepted().opened({ ...WRITTEN, folder: null });
    const sentBy = (id: MemorySetId, repository: string) =>
      opened.writtenIn({
        id,
        source: MemorySetSource.of({ repository, path: 'memory' }),
      });

    expect(sentBy(WRITTEN.setId, 'acme/handbook')).toBe(true);
    expect(sentBy(WRITTEN.setId, 'acme/api')).toBe(false);
    expect(sentBy(MemorySetId.of('set_2'), 'acme/handbook')).toBe(false);
    expect(opened.writtenIn({ id: WRITTEN.setId, source: null })).toBe(true);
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
    const forgettingFor = (reason: string) =>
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

    expect(forgettingFor('  It is wrong now.  ').forgets?.reason).toBe(
      'It is wrong now.',
    );
    expect(() => forgettingFor('   ')).toThrow('says why to forget');
    expect(() => forgettingFor('x'.repeat(501))).toThrow('says why to forget');
  });
});
