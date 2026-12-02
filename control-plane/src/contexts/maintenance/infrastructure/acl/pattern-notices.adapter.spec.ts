import type { PatternNotice } from '@maintenance/application/ports/pattern-notices.port';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { PatternNotices } from '@maintenance/infrastructure/acl/pattern-notices.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  NoticeOf,
  NoticesPort,
} from '@work/application/ports/notices.port';
import { describe, expect, it } from 'vitest';

const PLACE = {
  patternId: PatternId.of('pattern_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
};

const noticed = async (notice: PatternNotice): Promise<NoticeOf[]> => {
  const created: NoticeOf[] = [];

  await new PatternNotices(
    partial<NoticesPort>({
      create: async (each) => {
        created.push(each);
      },
    }),
  ).surfaced(notice);

  return created;
};

describe('the notice of a surfaced pattern', () => {
  it('resolves itself once the team files or dismisses the pattern, so no person resolves it on opening', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary: 'Agents forget the null check',
        evidence: { source: 'corrections', corrections: 3, tasks: 2 },
      }),
    ).toEqual([
      expect.objectContaining({
        form: 'pattern',
        subject: 'pattern pattern_1',
        link: 'insights?tab=patterns&pattern=pattern_1',
        autoResolve: true,
        linkLabel: 'Open the pattern',
        headline:
          'People keep correcting the agents for the same thing: Agents forget the null check',
        points: ['3 corrections', '2 tasks'],
      }),
    ]);
  });

  it('says what a usage pattern found, not that people corrected anything', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary:
          'Implementation costs $0.84 per accepted run, 2.6× its baseline of $0.32',
        evidence: {
          source: 'usage',
          detector: 'cost-outlier',
          proposal: null,
          runs: 10,
          tasks: 4,
        },
      }),
    ).toEqual([
      expect.objectContaining({
        headline:
          'The runs show a usage pattern: Implementation costs $0.84 per accepted run, 2.6× its baseline of $0.32',
        points: ['Cost outlier', '10 runs', '4 tasks'],
      }),
    ]);
  });

  it('names the unused skill or tool detector so that it fits a pattern about a tool', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary:
          'Implementation had the tool checks on 60 runs in a row, and none of them called it',
        evidence: {
          source: 'usage',
          detector: 'unused-skill',
          proposal: null,
          runs: 60,
          tasks: 59,
        },
      }),
    ).toEqual([
      expect.objectContaining({
        points: ['Unused skill or tool', '60 runs', '59 tasks'],
      }),
    ]);
  });

  it('tells the team what to agree on when a usage pattern goes to the team', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary:
          'Review sent work from Implementation back on 3 tasks in the last 14 days',
        evidence: {
          source: 'usage',
          detector: 'hand-off-bounce',
          proposal:
            'Agree on what work from Implementation must have before Review takes it',
          runs: 4,
          tasks: 3,
        },
      }),
    ).toEqual([
      expect.objectContaining({
        points: [
          'Hand-off bounce',
          '4 runs',
          '3 tasks',
          'Agree on what work from Implementation must have before Review takes it',
        ],
      }),
    ]);
  });
});
