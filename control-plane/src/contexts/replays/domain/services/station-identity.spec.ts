import { createHash } from 'node:crypto';

import {
  type StationIdentityFacts,
  stationHashesOf,
} from '@replays/domain/services/station-identity';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
import { describe, expect, it } from 'vitest';

const JUDGE = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'opus',
  effort: 'high',
});

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const FACTS: StationIdentityFacts = {
  fingerprint: 'a'.repeat(64),
  handoverWords: ['ship'],
  ends: false,
  check: 'npm test',
  diffs: true,
  judge: null,
  rubricHash: null,
  trialTools: [],
};

describe('stationHashesOf', () => {
  it('behaves differently when a replay of it can call other tools', () => {
    const without = stationHashesOf(FACTS, JUDGE, sha256);
    const withTool = stationHashesOf(
      { ...FACTS, trialTools: ['sentry.get-latest-event'] },
      JUDGE,
      sha256,
    );

    expect(withTool.behaviour).not.toBe(without.behaviour);
    expect(withTool.scoring).not.toBe(without.scoring);
  });

  it('behaves the same when only how it is scored changes', () => {
    expect(
      stationHashesOf({ ...FACTS, check: 'npm run lint' }, JUDGE, sha256)
        .behaviour,
    ).toBe(stationHashesOf(FACTS, JUDGE, sha256).behaviour);
  });

  it('scores differently, and so asks for recalibration, when the team changes its judge', () => {
    const other = TeamJudge.of({
      harness: 'codex',
      profile: 'careful',
      model: 'gpt-5',
      effort: 'high',
    });

    expect(stationHashesOf(FACTS, other, sha256).scoring).not.toBe(
      stationHashesOf(FACTS, JUDGE, sha256).scoring,
    );
    expect(stationHashesOf(FACTS, other, sha256).behaviour).toBe(
      stationHashesOf(FACTS, JUDGE, sha256).behaviour,
    );
  });

  it('scores with no judge where the team set none', () => {
    expect(stationHashesOf(FACTS, null, sha256).scoring).not.toBe(
      stationHashesOf(FACTS, JUDGE, sha256).scoring,
    );
  });
});
