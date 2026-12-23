import type { OrderedAssistSessions } from '@assist/application/ports/assist-session-waits.port';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import {
  type JudgeProfile,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import { AssistJudgingWaits } from '@replays/infrastructure/judging/assist-judging-waits';
import { changeSessionOf } from '@replays/infrastructure/judging/assist-rounds';
import type { QueuedWaitFact } from '@runs/application/ports/queued-waits.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const SINCE = new Date('2026-12-23T10:00:00.000Z');

const PROFILE: JudgeProfile = {
  key: 'judge',
  rules: [],
  mcpServers: [],
  native: {},
  secrets: [],
  sandboxEnv: [],
};

const judgeOn = (model: string): TeamJudge =>
  TeamJudge.of({
    harness: 'claude-code',
    profile: 'judge',
    model,
    effort: 'high',
  });

const ROUND = ChangeJudgingRound.of({
  runId: RunId.of('run_1'),
  judging: 1,
  attempt: 2,
});

const WAIT = {
  since: SINCE,
  quiet: null,
  image: null,
  until: null,
  harness: null,
};

const reading = (waits: readonly QueuedWaitFact[]) => {
  const asked: OrderedAssistSessions[] = [];

  return {
    asked,
    waits: new AssistJudgingWaits({
      waitsOf: async (sessions) => {
        asked.push(sessions);
        return waits;
      },
    }),
  };
};

const askedOf = (judge: TeamJudge) => ({
  workspaceId: WorkspaceId.of('ws_1'),
  judge,
  judgeProfile: PROFILE,
  rounds: [ROUND],
});

describe('AssistJudgingWaits', () => {
  it('asks for the sessions as the judge ordered them, never for those of another judge', async () => {
    const { asked, waits } = reading([]);

    await waits.of(askedOf(judgeOn('opus')));
    await waits.of(askedOf(judgeOn('sonnet')));

    expect(asked[0]).toEqual({
      workspaceId: 'ws_1',
      purpose: 'replays.change-judge',
      keys: [changeSessionOf(ROUND, judgeOn('opus'), PROFILE).key],
    });
    expect(asked[1]?.keys).not.toEqual(asked[0]?.keys);
  });

  it('keeps the reason of a stuck run, and only that the others wait their turn', async () => {
    const { waits } = reading([
      { ...WAIT, itsTurn: true, reason: 'hosts-pull' },
      { ...WAIT, itsTurn: false, reason: 'no-pool-matches' },
    ]);

    expect(await waits.of(askedOf(judgeOn('opus')))).toEqual([
      { itsTurn: true },
      { ...WAIT, itsTurn: false, reason: 'no-pool-matches' },
    ]);
  });
});
