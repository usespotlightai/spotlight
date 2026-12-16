import { createHash } from 'node:crypto';

import {
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type {
  LinesPort,
  StationView,
} from '@replays/application/ports/lines.port';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
import { StationConfigCandidates } from '@replays/infrastructure/acl/station-config-candidates.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  LiveStationConfig,
  StationConfigCandidatesPort,
} from '@work/application/ports/station-config-candidates.port';
import { describe, expect, it } from 'vitest';

const LIVE: LiveStationConfig = {
  lineKey: 'delivery',
  config: {
    fingerprint: 'a'.repeat(64),
    handoverWords: ['ship'],
    ends: false,
    check: 'npm test',
    diffs: true,
    judge: null,
    rubricHash: null,
    trialTools: ['sentry.get-latest-event'],
    dependsOn: { harnessProfile: null, skills: [], tools: [] },
  },
  agentFingerprint: 'b'.repeat(64),
};

const JUDGE = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'opus',
  effort: 'high',
});

const LINES = partial<LinesPort>({
  station: async () => partial<StationView>({ teamId: TeamId.of('team_1') }),
});

const judging = (judge: TeamJudge | null): JudgesPort =>
  judgesReading(() =>
    judge
      ? { status: 'set', judge, profile: A_JUDGE_PROFILE }
      : { status: 'unset' },
  );

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const live = (judge: TeamJudge | null = JUDGE) =>
  new StationConfigCandidates(
    partial<StationConfigCandidatesPort>({
      live: async () => LIVE,
    }),
    { sha256 },
    LINES,
    judging(judge),
  ).live(LineId.of('line_1'), StationId.of('station_1'));

describe('StationConfigCandidates.live', () => {
  it('names the config by the hashes of how it behaves, with the tools a replay of it can call, and how it is scored', async () => {
    const behaviour = sha256(
      JSON.stringify({
        fingerprint: 'a'.repeat(64),
        options: ['ship'],
        ends: false,
        trialTools: ['sentry.get-latest-event'],
      }),
    );
    const read = await live();

    expect(read?.hashes.behaviour).toBe(behaviour);
    expect(read?.hashes.scoring).toBe(
      sha256(
        JSON.stringify({
          behaviour,
          check: 'npm test',
          diffs: true,
          judge: null,
          judgedBy: JUDGE.identity,
        }),
      ),
    );
    expect(read?.scoring.checksChanges).toBe(true);
    expect(read?.scoring.rubricVersion).toBeNull();
  });

  it('versions a rubric with the model that judges it, so readings judged by another model are not mixed in', async () => {
    const rubricHash = 'c'.repeat(64);
    const read = await new StationConfigCandidates(
      partial<StationConfigCandidatesPort>({
        live: async () => ({
          ...LIVE,
          config: {
            ...LIVE.config,
            judge: { claims: ['It ships.'], passThreshold: 1, mustHold: [] },
            rubricHash,
          },
        }),
      }),
      { sha256 },
      LINES,
      judging(JUDGE),
    ).live(LineId.of('line_1'), StationId.of('station_1'));

    expect(read?.scoring.rubricVersion).toBe(
      sha256(JSON.stringify({ rubric: rubricHash, judgedBy: JUDGE.identity })),
    );
    expect(read?.scoring.rubricVersion).not.toBe(rubricHash);
  });

  it('goes stale when the team changes its judge, as a changed rubric does', async () => {
    const other = TeamJudge.of({
      harness: 'codex',
      profile: 'careful',
      model: 'gpt-5',
      effort: 'high',
    });

    expect((await live(other))?.hashes.scoring).not.toBe(
      (await live())?.hashes.scoring,
    );
  });
});
