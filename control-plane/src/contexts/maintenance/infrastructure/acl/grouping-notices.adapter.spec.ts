import { GroupingNotices } from '@maintenance/infrastructure/acl/grouping-notices.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  NoticeOf,
  NoticesPort,
} from '@work/application/ports/notices.port';
import { describe, expect, it } from 'vitest';

describe('the notice of grouping held by the cap (DOP-57)', () => {
  it('says what waits, until when and what sets the cap, once for the month', async () => {
    const created: NoticeOf[] = [];

    await new GroupingNotices(
      partial<NoticesPort>({
        create: async (each) => {
          created.push(each);
        },
      }),
    ).held({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      month: '2027-01',
      spentUsd: 35.1,
      capUsd: 35,
      lines: 7,
      until: new Date('2027-02-01T00:00:00.000Z'),
    });

    expect(created).toEqual([
      expect.objectContaining({
        form: 'advice',
        subject: 'correction grouping held 2027-01',
        autoResolve: false,
        headline:
          'Corrections wait until 2027-02-01 to be grouped into patterns: the team spent its grouping cap for 2027-01',
        points: [
          'Grouping the team’s corrections cost 35.10 USD this month, of a 35.00 USD cap. Corrections on tasks decided after the cap was spent count towards no pattern yet.',
          'Spotlight groups them by itself from 2027-02-01, when the cap starts again. Nothing is lost meanwhile.',
          'The cap is 5.00 USD a month for each line of the team, 7 lines now. No setting changes it yet, and a line added this month does not release what waits.',
        ],
      }),
    ]);
  });
});

describe('the notice that Spotlight can’t read a repository', () => {
  it('is raised again from the latest refusal on, and ends when the last repository was read', async () => {
    const created: NoticeOf[] = [];
    const resolved: Parameters<NoticesPort['resolve']>[0][] = [];
    const notices = new GroupingNotices(
      partial<NoticesPort>({
        create: async (each) => {
          created.push(each);
        },
        resolve: async (each) => {
          resolved.push(each);
        },
      }),
    );
    const teamId = TeamId.of('team_1');
    const refusedAt = new Date('2026-12-23T10:00:00.000Z');
    const at = new Date('2026-12-23T12:00:00.000Z');

    await notices.causesUnreadable({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId,
      refusedAt,
    });
    await notices.causesReadable(teamId, at);

    expect(created).toEqual([
      expect.objectContaining({
        headline:
          'Spotlight can’t read some of the team’s repositories on GitHub, so send-backs after the base moved count against the agent.',
        autoResolve: false,
        cameBackAt: refusedAt,
      }),
    ]);
    expect(resolved).toEqual([
      { teamId, form: 'advice', subject: created[0]?.subject, endedAt: at },
    ]);
  });
});

describe('the notice that Spotlight can’t read some send-backs', () => {
  it('says at least one point, since a notice without one is refused', async () => {
    const created: NoticeOf[] = [];

    await new GroupingNotices(
      partial<NoticesPort>({
        create: async (each) => {
          created.push(each);
        },
      }),
    ).causesStuck({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
    });

    expect(created[0]?.points).toHaveLength(1);
  });
});
