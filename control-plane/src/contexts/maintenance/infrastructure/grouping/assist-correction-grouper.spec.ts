import type {
  AssistSessionsPort,
  AssistState,
} from '@assist/application/ports/assist-sessions.port';
import type { GroupingRequest } from '@maintenance/application/ports/correction-grouper.port';
import {
  ESTIMATED,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { AssistCorrectionGrouper } from '@maintenance/infrastructure/grouping/assist-correction-grouper';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const REQUEST: GroupingRequest = {
  workspaceId: WorkspaceId.of('ws_1'),
  taskId: TaskId.of('task_1'),
  round: 1,
  basedOnRun: RunId.of('run_1'),
  taskTitle: 'Read the timeout from settings',
  corrections: [],
  patterns: [],
};

const answering = (state: AssistState): AssistCorrectionGrouper => {
  const sessions: AssistSessionsPort = { request: async () => state };
  return new AssistCorrectionGrouper(sessions);
};

describe('grouping corrections in an assist session', () => {
  it('charges a failed session the cost it reported', async () => {
    const grouping = await answering({
      status: 'failed',
      reason: 'run-failed',
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        cost: { amount: 0.02, currency: 'USD' },
      },
    }).group(REQUEST);

    expect(grouping).toEqual({
      status: 'failed',
      reason: 'run-failed',
      charge: reported({ amount: 0.02, currency: 'USD' }),
    });
  });

  it('charges a session with usage but no price as unpriced', async () => {
    const grouping = await answering({
      status: 'failed',
      reason: 'run-failed',
      usage: { inputTokens: 10, outputTokens: 5, cost: null },
    }).group(REQUEST);

    expect(grouping).toMatchObject({ charge: reported(null) });
  });

  it('charges the estimate for a session that reported no usage', async () => {
    const grouping = await answering({
      status: 'failed',
      reason: 'run-failed',
      usage: null,
    }).group(REQUEST);

    expect(grouping).toMatchObject({ charge: ESTIMATED });
  });
});
