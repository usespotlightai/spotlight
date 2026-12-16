import type { TeamJudgeReadingsPort } from '@configuration/application/ports/team-judge-readings.port';
import { InMemoryJudgeRefusals } from '@replays/domain/repositories/judge-refusal.fake-spec';
import { judgeStampOf } from '@replays/domain/value-objects/team-judge.vo';
import { Judges } from '@replays/infrastructure/acl/judges.adapter';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const JUDGE = {
  harness: 'claude-code',
  profile: 'careful',
  model: 'claude-opus-5-5',
  effort: 'high',
};

const CAREFUL = {
  key: 'careful',
  rules: [
    { decision: 'deny' as const, kind: 'read' as const, pattern: '.env' },
  ],
  mcpServers: [
    { name: 'linear', command: 'npx', args: ['linear-mcp'], env: {} },
  ],
  native: { includeCoAuthoredBy: false },
  secrets: ['LINEAR_API_KEY'],
  sandboxEnv: [{ variable: 'GH_TOKEN', secret: 'GITHUB_TOKEN' }],
};

const readings: TeamJudgeReadingsPort = {
  of: async () => ({ status: 'set', judge: JUDGE, profile: CAREFUL }),
};

describe('Judges', () => {
  it('runs the judge on its profile’s rules and harness settings alone: no MCP server, secret or sandbox env', async () => {
    const reading = await new Judges(readings, new InMemoryJudgeRefusals()).of(
      TeamId.of('team_1'),
    );

    expect(reading).toMatchObject({
      status: 'set',
      profile: {
        key: 'careful',
        rules: CAREFUL.rules,
        native: CAREFUL.native,
        mcpServers: [],
        secrets: [],
        sandboxEnv: [],
      },
    });
  });

  it('reads a judge whose run runs refused as unusable, saying what to change, until its judge or profile changes', async () => {
    const refusals = new InMemoryJudgeRefusals();
    const judges = new Judges(readings, refusals);
    const set = await judges.of(TeamId.of('team_1'));

    if (set.status !== 'set') {
      throw new Error('the judge should read as set');
    }

    await refusals.record({
      teamId: TeamId.of('team_1'),
      stamp: judgeStampOf(set.judge, set.profile),
      at: new Date(),
    });

    expect(await judges.of(TeamId.of('team_1'))).toMatchObject({
      status: 'unusable',
      reason:
        "Runners refused the judge's run, so change its harness or profile in Terraform.",
    });

    await refusals.record({
      teamId: TeamId.of('team_1'),
      stamp: 'another judge',
      at: new Date(),
    });

    expect((await judges.of(TeamId.of('team_1'))).status).toBe('set');
  });
});
