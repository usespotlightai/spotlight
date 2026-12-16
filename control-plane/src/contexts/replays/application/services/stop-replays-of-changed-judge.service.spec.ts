import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { aReplay, aSearch, NOW } from '@replays/domain/replays.fake-spec';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { isWithoutAVerdict } from '@replays/domain/value-objects/search-stop-reason';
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

const stopping = async (reading: JudgeReading, search?: Search) => {
  const replay = aReplay(
    search ? { id: 'replay_seed', searchId: search.id } : {},
  );
  const kept = new Map<string, Replay>([[replay.id.value, replay]]);
  const searched = new Map<string, Search>(
    search ? [[search.id.value, search]] : [],
  );
  const searches: Pick<SearchRepository, 'activeOfTeam' | 'locked' | 'save'> = {
    activeOfTeam: async () =>
      [...searched.values()].filter((each) => each.isActive),
    locked: async (id) => searched.get(id.value) ?? null,
    save: async (saved) => {
      searched.set(saved.id.value, saved);
    },
  };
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
    searches,
    judgesReading(() => reading),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => {} },
  ).judgeChanged(replay.teamId);

  return {
    replay: kept.get(replay.id.value),
    search: search && searched.get(search.id.value),
  };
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
    const { replay } = await stopping({
      status: 'set',
      judge: ANOTHER,
      profile: PROFILE,
    });

    expect(replay?.stoppedBecause).toBe('judge-changed');
  });

  it('keeps a replay its judge still judges', async () => {
    const { replay } = await stopping({
      status: 'set',
      judge: A_TEAM_JUDGE,
      profile: PROFILE,
    });

    expect(replay?.stoppedBecause).toBeNull();
  });

  it('keeps a replay while judging is held, so it is judged once the judge is set again', async () => {
    const { replay } = await stopping({ status: 'unset' });

    expect(replay?.stoppedBecause).toBeNull();
  });

  it('ends a search whose seed the replaced judge scored, as judge-changed, with no verdict', async () => {
    const { search } = await stopping(
      { status: 'set', judge: ANOTHER, profile: PROFILE },
      aSearch(),
    );

    expect(search?.isActive).toBe(false);
    expect(search?.stopReason).toBe('judge-changed');
    expect(isWithoutAVerdict('judge-changed')).toBe(true);
  });

  it('leaves a search its judge still judges', async () => {
    const { search } = await stopping(
      { status: 'set', judge: A_TEAM_JUDGE, profile: PROFILE },
      aSearch(),
    );

    expect(search?.isActive).toBe(true);
  });
});
