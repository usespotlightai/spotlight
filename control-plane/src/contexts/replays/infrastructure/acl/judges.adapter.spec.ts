import type { TeamJudgeReadingsPort } from '@configuration/application/ports/team-judge-readings.port';
import { InMemoryJudgeRefusals } from '@replays/domain/repositories/judge-refusal.fake-spec';
import {
  judgeStampOf,
  REFUSAL_HOLDS_MS,
} from '@replays/domain/value-objects/team-judge.vo';
import { Judges } from '@replays/infrastructure/acl/judges.adapter';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-16T09:00:00.000Z');
const CLOCK = { now: () => NOW, sleep: async () => {} };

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
    const reading = await new Judges(
      readings,
      new InMemoryJudgeRefusals(),
      CLOCK,
    ).of(TeamId.of('team_1'));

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

  it('reads a judge Spotlight refused to run as unusable, saying what to change, until its judge or profile changes', async () => {
    const refusals = new InMemoryJudgeRefusals();
    const judges = new Judges(readings, refusals, CLOCK);
    const set = await judges.of(TeamId.of('team_1'));

    if (set.status !== 'set') {
      throw new Error('the judge should read as set');
    }

    await refusals.record({
      teamId: TeamId.of('team_1'),
      stamp: judgeStampOf(set.judge, set.profile),
      at: NOW,
    });

    expect(await judges.of(TeamId.of('team_1'))).toMatchObject({
      status: 'unusable',
      reason:
        "Spotlight can't run this judge, so change its harness or profile in Terraform.",
    });

    await refusals.record({
      teamId: TeamId.of('team_1'),
      stamp: 'another judge',
      at: NOW,
    });

    expect((await judges.of(TeamId.of('team_1'))).status).toBe('set');
  });

  it('tries a refused judge again once the refusal is a day old, so a fix in Spotlight is picked up', async () => {
    const refusals = new InMemoryJudgeRefusals();
    let now = NOW;
    const judges = new Judges(readings, refusals, {
      now: () => now,
      sleep: async () => {},
    });
    const set = await judges.of(TeamId.of('team_1'));

    if (set.status !== 'set') {
      throw new Error('the judge should read as set');
    }

    await refusals.record({
      teamId: TeamId.of('team_1'),
      stamp: judgeStampOf(set.judge, set.profile),
      at: NOW,
    });
    now = new Date(NOW.getTime() + REFUSAL_HOLDS_MS - 1);

    expect((await judges.of(TeamId.of('team_1'))).status).toBe('unusable');

    now = new Date(NOW.getTime() + REFUSAL_HOLDS_MS);

    expect((await judges.of(TeamId.of('team_1'))).status).toBe('set');
  });
});
