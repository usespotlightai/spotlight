import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
import {
  changeRoundOf,
  changeSessionOf,
  sessionsOfJudging,
  pairRoundOf,
  pairSessionOf,
} from '@replays/infrastructure/judging/assist-rounds';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const settled = (session: { purpose: string; key: string }) => ({
  workspaceId: 'workspace_1',
  ...session,
});

const JUDGE = TeamJudge.of({
  harness: 'codex',
  profile: 'careful',
  model: 'gpt-5',
  effort: 'xhigh',
});

const PROFILE = {
  key: 'careful',
  rules: [],
  mcpServers: [],
  native: {},
  secrets: [],
  sandboxEnv: [],
};

const CHANGE = ChangeJudgingRound.of({
  runId: RunId.of('replay_1'),
  judging: 2,
  attempt: 3,
});

const PAIR = SideBySideJudgingRound.of({
  runId: RunId.of('replay_1'),
  otherRunId: RunId.of('replay_2'),
  attempt: 1,
});

describe('the assist sessions of replays’ judging rounds', () => {
  it('finds the sessions of one judging by their keys, whichever try it was and whatever the run is called', () => {
    const { purpose, keys } = sessionsOfJudging(2);
    const found = (judging: 1 | 2 | 3, attempt: number) => {
      const session = changeSessionOf(
        ChangeJudgingRound.of({
          runId: RunId.of('replay:2:1'),
          judging,
          attempt,
        }),
        JUDGE,
        PROFILE,
      );

      return session.purpose === purpose && new RegExp(keys).test(session.key);
    };

    expect([found(2, 1), found(2, 3)]).toEqual([true, true]);
    expect([found(1, 2), found(3, 2)]).toEqual([false, false]);
  });

  it('names a change judging round’s session by its run, judging and try, based on the run but on the team’s judge', () => {
    const session = changeSessionOf(CHANGE, JUDGE, PROFILE);

    expect(session.key).toMatch(/^change-judging:replay_1:2:3:[0-9a-f]{12}$/);
    expect(session).toEqual({
      purpose: 'replays.change-judge',
      key: session.key,
      basedOnRun: 'replay_1',
      runsOn: {
        harness: 'codex',
        profile: PROFILE,
        model: 'gpt-5',
        effort: 'xhigh',
      },
    });
  });

  it('names one session per pass of a side-by-side round, based on the run but on the team’s judge', () => {
    const session = pairSessionOf(PAIR, 'other-first', JUDGE, PROFILE);

    expect(session.key).toMatch(
      /^side-by-side-judging:replay_1:replay_2:1:other-first:[0-9a-f]{12}$/,
    );
    expect(session).toEqual({
      purpose: 'replays.side-by-side-judge',
      key: session.key,
      basedOnRun: 'replay_1',
      runsOn: {
        harness: 'codex',
        profile: PROFILE,
        model: 'gpt-5',
        effort: 'xhigh',
      },
    });
  });

  it('keys a round asked of another judge apart, so no session of one judge answers another', () => {
    const other = TeamJudge.of({
      harness: JUDGE.harness,
      profile: JUDGE.profile,
      model: JUDGE.model,
      effort: 'low',
    });

    expect(changeSessionOf(CHANGE, other, PROFILE).key).not.toEqual(
      changeSessionOf(CHANGE, JUDGE, PROFILE).key,
    );
    expect(pairSessionOf(PAIR, 'run-first', other, PROFILE).key).not.toEqual(
      pairSessionOf(PAIR, 'run-first', JUDGE, PROFILE).key,
    );
  });

  it('reads back a round from a key written before team judges', () => {
    expect(
      changeRoundOf(
        settled({
          purpose: 'replays.change-judge',
          key: 'change-judging:replay_1:2:3',
        }),
      ),
    ).toEqual(CHANGE);
  });

  it('reads back every round from the session it named', () => {
    expect(
      changeRoundOf(settled(changeSessionOf(CHANGE, JUDGE, PROFILE))),
    ).toEqual(CHANGE);
    expect(
      pairRoundOf(settled(pairSessionOf(PAIR, 'run-first', JUDGE, PROFILE))),
    ).toEqual(PAIR);
  });

  it('names no round for a session of another purpose or a key it did not write', () => {
    expect(
      changeRoundOf(
        settled({ purpose: 'memory.consolidate', key: 'change-judging:a:1:1' }),
      ),
    ).toBeNull();
    expect(
      changeRoundOf(
        settled({
          purpose: 'replays.change-judge',
          key: 'change-judging:a:8:1',
        }),
      ),
    ).toBeNull();
    expect(
      pairRoundOf(
        settled({
          purpose: 'replays.side-by-side-judge',
          key: 'side-by-side-judging:a:b:1:sideways',
        }),
      ),
    ).toBeNull();
  });
});
