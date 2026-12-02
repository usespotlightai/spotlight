import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const stored = (state: 'open' | 'created', taskId: TaskId | null) =>
  TaskProposal.rehydrate({
    position: ProposalPosition.of(1),
    placement: ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    }),
    title: TaskTitle.of('Back off exponentially'),
    description: null,
    base: null,
    state,
    taskId,
    decidedAt: null,
  });

describe('TaskProposal', () => {
  it('names a task once, and only once, it has created it', () => {
    expect(stored('created', TaskId.of('task_1')).taskId?.value).toBe('task_1');
    expect(() => stored('created', null)).toThrow(InconsistentStateError);
    expect(() => stored('open', TaskId.of('task_1'))).toThrow(
      InconsistentStateError,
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
