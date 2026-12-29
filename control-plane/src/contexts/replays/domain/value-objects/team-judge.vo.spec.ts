import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { judgeStatusOf } from '@replays/domain/value-objects/team-judge.vo';
import { describe, expect, it } from 'vitest';

describe('judgeStatusOf', () => {
  it('names the judge without a label, which each screen writes itself', () => {
    expect(
      judgeStatusOf({
        status: 'set',
        judge: A_TEAM_JUDGE,
        profile: {
          key: 'careful',
          rules: [],
          mcpServers: [],
          native: {},
          secrets: [],
          sandboxEnv: [],
        },
      }),
    ).toEqual({
      judgedBy: 'claude-opus-5-5 (high) on profile careful',
      heldBecause: null,
    });
  });
});
