import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { ProposalList } from '@work/domain/services/proposal-list';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-28T10:00:00Z');

const open = (number: number, blockedBy: readonly number[] = []) => ({
  number,
  proposal: TaskProposal.open({
    position: ProposalPosition.of(number),
    placement: ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    }),
    title: TaskTitle.of(`Proposal ${number}`),
    description: null,
    base: null,
    blockedBy: blockedBy.map((each) => ProposalPosition.of(each)),
    blockedByTasks: [TaskId.of('task_plan')],
  }),
});

describe('ProposalList', () => {
  it('replaces each open proposal named once, and leaves decided ones be', () => {
    const decided = open(2);
    const list = [
      open(1),
      { ...decided, proposal: decided.proposal.dismiss(NOW) },
    ];

    expect(
      ProposalList.replacedBy(list, [1, 1, 2], ProposalPosition.of(3), NOW).map(
        (each) => [each.position.value, each.state, each.replacedBy],
      ),
    ).toEqual([[1, 'replaced', ProposalPosition.of(3)]]);
    expect(() =>
      ProposalList.replacedBy(list, [3], ProposalPosition.of(4), NOW),
    ).toThrow(InvalidTaskProposalError);
  });

  it('waits for a proposal that is there and still stands', () => {
    const replaced = open(2);
    const list = [
      open(1),
      {
        ...replaced,
        proposal: replaced.proposal.replace(ProposalPosition.of(3), NOW),
      },
    ];

    expect(ProposalList.positionsOf(list, [1, 1])).toEqual([
      ProposalPosition.of(1),
    ]);
    expect(() => ProposalList.positionsOf(list, [2])).toThrow(
      'Proposal 2 is replaced. A proposal cannot wait for it.',
    );
    expect(() => ProposalList.positionsOf(list, [3])).toThrow(
      'There is no proposal 3 to wait for.',
    );
  });

  it('turns the proposals a proposal waits for into the tasks they became, after the tasks it names', () => {
    const first = open(1);
    const list = [
      {
        ...first,
        proposal: first.proposal
          .accept(NOW)
          .createdAs(TaskId.of('task_1'), NOW),
      },
      open(2),
    ];

    expect(ProposalList.blockersOf(list, open(3, [1]).proposal)).toEqual([
      TaskId.of('task_1'),
      TaskId.of('task_plan'),
    ]);
    expect(() => ProposalList.blockersOf(list, open(3, [2]).proposal)).toThrow(
      'This proposal waits for proposal 2. Create that task first.',
    );
  });
});
