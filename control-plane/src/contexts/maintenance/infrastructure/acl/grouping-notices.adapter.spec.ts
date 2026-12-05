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
