import { SweepLineUsageHandler } from '@maintenance/application/commands/handlers/sweep-line-usage.handler';
import { SweepLineUsageCommand } from '@maintenance/application/commands/sweep-line-usage.command';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import { UsageDetectionSchedule } from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-12T02:19:00.000Z');

// The person is on team_1 and team_2 of ws_1, and Spotlight knows one line.
const handling = (line: { team: string; workspace: string } | null) => {
  const swept: string[] = [];
  const handler = new SweepLineUsageHandler(
    new MaintenanceAccess({
      maySpend: async () => false,
      viewerOf: async (team, viewer) =>
        viewer.value === 'user_1' && ['team_1', 'team_2'].includes(team.value)
          ? { workspaceId: WorkspaceId.of('ws_1'), by: UserId.of('user_1') }
          : null,
    }),
    partial<LinesPort>({
      line: async (id: LineId) =>
        line && id.value === 'line_1'
          ? partial<MaintainedLine>({
              id,
              teamId: TeamId.of(line.team),
              workspaceId: WorkspaceId.of(line.workspace),
            })
          : null,
    }),
    partial<UsageDetectionSchedules>({
      sweepAsked: async (id: LineId) => {
        swept.push(id.value);

        return UsageDetectionSchedule.first(id, NOW);
      },
    }),
  );
  const asked = (teamId: string, viewerId = 'user_1') =>
    handler.execute(new SweepLineUsageCommand('line_1', { teamId, viewerId }));

  return { handler, swept, asked };
};

describe('SweepLineUsageHandler', () => {
  it('sweeps a line of the team for a member of it, and says when it is due', async () => {
    const { asked, swept } = handling({ team: 'team_1', workspace: 'ws_1' });

    expect(await asked('team_1')).toEqual({
      lineId: 'line_1',
      sweepDueAt: NOW.toISOString(),
    });
    expect(swept).toEqual(['line_1']);
  });

  it('sweeps no line of another team or workspace, no unknown line, and none for a person who is not on the team', async () => {
    for (const { line, team, viewer } of [
      { line: { team: 'team_1', workspace: 'ws_1' }, team: 'team_2' },
      { line: { team: 'team_1', workspace: 'ws_2' }, team: 'team_1' },
      { line: null, team: 'team_1' },
      {
        line: { team: 'team_1', workspace: 'ws_1' },
        team: 'team_1',
        viewer: 'user_9',
      },
    ]) {
      const { asked, swept } = handling(line);

      await expect(asked(team, viewer)).rejects.toMatchObject({
        kind: 'not-found',
        message: `No team ${team} for this caller.`,
      });
      expect(swept).toEqual([]);
    }
  });

  it('sweeps any line for the operator of the deployment, and says when it knows none', async () => {
    const known = handling({ team: 'team_7', workspace: 'ws_7' });
    const unknown = handling(null);

    await known.handler.execute(new SweepLineUsageCommand('line_1', null));
    await expect(
      unknown.handler.execute(new SweepLineUsageCommand('line_1', null)),
    ).rejects.toMatchObject({ kind: 'not-found', message: 'No line line_1.' });

    expect(known.swept).toEqual(['line_1']);
    expect(unknown.swept).toEqual([]);
  });
});
