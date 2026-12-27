import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { aSurfacedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const PATTERN = aSurfacedPattern('p1', new Date('2026-12-04T12:00:00Z'));

// Everybody but a stranger reads the workspace, and one of them is on the team of the pattern.
const patterns = new TeamPatterns(
  new MaintenanceAccess({
    viewerOf: async (_teamId, by) =>
      by.value === 'stranger' ? null : { workspaceId: PATTERN.workspaceId, by },
    mayAct: async (teamId, by) =>
      teamId.equals(PATTERN.teamId) && by.value === 'member',
  }),
  partial<PatternRepository>({ find: async () => PATTERN }),
);

const askedBy = (viewerId: string, teamId = PATTERN.teamId.value) => ({
  teamId,
  patternId: 'p1',
  viewerId,
});

describe('a pattern of a team', () => {
  it('is seen by a person who only reads the workspace', async () => {
    expect((await patterns.seen(askedBy('reader'))).pattern).toBe(PATTERN);
  });

  it('is given to a member of the team to change', async () => {
    expect(await patterns.toChange(askedBy('member'), 'dismiss')).toMatchObject(
      { pattern: PATTERN, viewer: { by: { value: 'member' } } },
    );
  });

  it.each([
    ['file', 'file its patterns'],
    ['dismiss', 'dismiss its patterns'],
    ['unlink', 'unlink its patterns'],
  ] as const)(
    'is not given to a reader to %s, who is told who can',
    async (action, what) => {
      await expect(
        patterns.toChange(askedBy('reader'), action),
      ).rejects.toMatchObject({
        kind: 'not-allowed',
        message: `Only members of the team and workspace admins can ${what}.`,
      });
    },
  );

  it('is not there for a stranger, or on another team', async () => {
    for (const asked of [
      askedBy('stranger'),
      askedBy('member', 'team_other'),
    ]) {
      await expect(patterns.toChange(asked, 'dismiss')).rejects.toMatchObject({
        kind: 'not-found',
      });
    }
  });
});
