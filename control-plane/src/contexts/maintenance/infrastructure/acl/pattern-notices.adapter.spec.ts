import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { PatternNotices } from '@maintenance/infrastructure/acl/pattern-notices.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  NoticeOf,
  NoticesPort,
} from '@work/application/ports/notices.port';
import { describe, expect, it } from 'vitest';

describe('the notice of a surfaced correction pattern', () => {
  it('resolves itself once the team files or dismisses the pattern, so no person resolves it on opening', async () => {
    const created: NoticeOf[] = [];

    await new PatternNotices(
      partial<NoticesPort>({
        create: async (notice) => {
          created.push(notice);
        },
      }),
    ).surfaced({
      patternId: PatternId.of('pattern_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      summary: 'Agents forget the null check',
      corrections: 3,
      tasks: 2,
      reopened: false,
    });

    expect(created).toEqual([
      expect.objectContaining({
        form: 'pattern',
        subject: 'correction-pattern pattern_1',
        autoResolve: true,
        linkLabel: 'Open the pattern',
        points: ['3 corrections', '2 tasks'],
      }),
    ]);
  });
});
