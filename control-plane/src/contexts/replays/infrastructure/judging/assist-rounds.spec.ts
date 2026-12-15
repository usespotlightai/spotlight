import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import {
  changeRoundOf,
  changeSessionOf,
  pairRoundOf,
  pairSessionOf,
} from '@replays/infrastructure/judging/assist-rounds';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const settled = (session: { purpose: string; key: string }) => ({
  workspaceId: 'workspace_1',
  ...session,
});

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
  it('names a change judging round’s session by its run, judging and try, based on the run but on the fixed judge model (R11-P1-66)', () => {
    expect(changeSessionOf(CHANGE)).toEqual({
      purpose: 'replays.change-judge',
      key: 'change-judging:replay_1:2:3',
      basedOnRun: 'replay_1',
      models: { 'claude-code': { model: 'opus', effort: 'high' } },
    });
  });

  it('names one session per pass of a side-by-side round, based on the run but on the fixed judge model', () => {
    expect(pairSessionOf(PAIR, 'other-first')).toEqual({
      purpose: 'replays.side-by-side-judge',
      key: 'side-by-side-judging:replay_1:replay_2:1:other-first',
      basedOnRun: 'replay_1',
      models: { 'claude-code': { model: 'opus', effort: 'high' } },
    });
  });

  it('reads back every round from the session it named', () => {
    expect(changeRoundOf(settled(changeSessionOf(CHANGE)))).toEqual(CHANGE);
    expect(pairRoundOf(settled(pairSessionOf(PAIR, 'run-first')))).toEqual(
      PAIR,
    );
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
