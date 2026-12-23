import { AssistJudgingWaits } from '@replays/infrastructure/judging/assist-judging-waits';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { expect, it } from 'vitest';

it('asks assist for the change judge’s sessions that are based on the judged runs', async () => {
  const asked: unknown[] = [];
  const waits = new AssistJudgingWaits({
    waitsOf: async (sessions) => {
      asked.push(sessions);
      return [];
    },
  });

  await waits.of(WorkspaceId.of('ws_1'), [RunId.of('run_1')]);

  expect(asked).toEqual([
    {
      workspaceId: 'ws_1',
      purpose: 'replays.change-judge',
      basedOnRuns: ['run_1'],
    },
  ]);
});
