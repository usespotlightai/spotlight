import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const opened = (position = 1) =>
  TaskProposal.open({
    position: ProposalPosition.of(position),
    placement: ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    }),
    title: TaskTitle.of('Back off exponentially'),
    description: null,
    base: null,
  });

describe('TaskProposal', () => {
  it('names the proposal that replaced it, until it is restored', () => {
    const replaced = opened().replace(
      ProposalPosition.of(4),
      new Date('2026-11-30T22:16:58.196Z'),
    );

    expect(replaced.state).toBe('replaced');
    expect(replaced.replacedBy).toEqual(ProposalPosition.of(4));
    expect(replaced.restore().replacedBy).toBeNull();
  });

  it('is replaced only by a proposal that comes after it', () => {
    expect(() => opened(2).replace(ProposalPosition.of(1), new Date())).toThrow(
      new InconsistentStateError(
        'task proposal',
        'is replaced by a proposal that does not come after it',
      ),
    );
  });

  it('waits for each earlier proposal and task once, however often it is named', () => {
    const proposal = TaskProposal.open({
      position: ProposalPosition.of(3),
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of('Web'),
      description: null,
      base: null,
      blockedBy: [
        ProposalPosition.of(1),
        ProposalPosition.of(2),
        ProposalPosition.of(1),
      ],
      blockedByTasks: [TaskId.of('task_1'), TaskId.of('task_1')],
    });

    expect(proposal.blockedBy).toEqual([
      ProposalPosition.of(1),
      ProposalPosition.of(2),
    ]);
    expect(proposal.blockedByTasks).toEqual([TaskId.of('task_1')]);
  });
});
