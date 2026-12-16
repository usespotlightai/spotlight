import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { aReplay, NOW } from '@replays/domain/replays.fake-spec';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import {
  type JudgeReading,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import { describe, expect, it } from 'vitest';

const ANOTHER = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'claude-sonnet-4-5',
  effort: 'high',
});

const stopping = async (reading: JudgeReading) => {
  const replay = aReplay();
  const kept = new Map<string, Replay>([[replay.id.value, replay]]);
  const replays: Pick<ReplayRepository, 'inProgressOfTeam' | 'find' | 'save'> =
    {
      inProgressOfTeam: async () =>
        [...kept.values()].filter((each) => each.isInProgress),
      find: async (id) => kept.get(id.value) ?? null,
      save: async (saved) => {
        kept.set(saved.id.value, saved);
      },
    };

  await new StopReplaysOfChangedJudge(
    replays,
    judgesReading(() => reading),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => {} },
  ).judgeChanged(replay.teamId);

  return kept.get(replay.id.value);
};

const PROFILE = {
  key: 'careful',
  rules: [],
  mcpServers: [],
  native: {},
  secrets: [],
  sandboxEnv: [],
};

describe('StopReplaysOfChangedJudge', () => {
  it('stops a running replay whose judge the team replaced, since nothing would judge its runs', async () => {
    const replay = await stopping({
      status: 'set',
      judge: ANOTHER,
      profile: PROFILE,
    });

    expect(replay?.stoppedBecause).toBe('judge-changed');
  });

  it('keeps a replay its judge still judges', async () => {
    const replay = await stopping({
      status: 'set',
      judge: A_TEAM_JUDGE,
      profile: PROFILE,
    });

    expect(replay?.stoppedBecause).toBeNull();
  });

  it('keeps a replay while judging is held, so it is judged once the judge is set again', async () => {
    const replay = await stopping({ status: 'unset' });

    expect(replay?.stoppedBecause).toBeNull();
  });
});
