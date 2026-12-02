import type { PeoplePort } from '@maintenance/application/ports/people.port';
import { SearchTeamPatternsHandler } from '@maintenance/application/queries/handlers/search-team-patterns.handler';
import { SearchTeamPatternsQuery } from '@maintenance/application/queries/search-team-patterns.query';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { NotOnTeamError } from '@maintenance/domain/exceptions/not-on-team.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-01T10:00:00.000Z');

const watching = (id: string, workspace = 'ws_1'): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of(workspace),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: `key-of-${id}`,
    summary: 'Agents forget the null check on optional settings',
    type: 'codebase',
    member: {
      correctionId: CorrectionId.of(`${id}_1`),
      taskId: TaskId.of('task_1'),
      stationId: StationId.of('station_build'),
      at: AT,
    },
    surfaces: false,
  });

const searching = (patterns: readonly Pattern[], member = true) =>
  new SearchTeamPatternsHandler(
    new MaintenanceAccess(
      partial<PeoplePort>({
        viewerOf: async () =>
          member
            ? { workspaceId: WorkspaceId.of('ws_1'), by: UserId.of('user_1') }
            : null,
      }),
    ),
    partial<PatternRepository>({ ofTeam: async () => [...patterns] }),
  );

const search = (text: string) =>
  new SearchTeamPatternsQuery('team_1', 'user_1', text);

describe('searching the patterns of a team', () => {
  it('finds the patterns whose summary holds each word, in any case', async () => {
    const found = await searching([aFiledPattern('pattern_1', AT)]).execute(
      search('NULL settings'),
    );

    expect(found).toEqual([
      {
        id: 'pattern_1',
        lineId: 'line_1',
        summary: 'Agents forget the null check on optional settings',
        state: 'filed',
      },
    ]);
    expect(
      await searching([aFiledPattern('pattern_1', AT)]).execute(
        search('null timeout'),
      ),
    ).toEqual([]);
  });

  it('leaves out a pattern that only watches, which no page shows', async () => {
    expect(
      await searching([watching('pattern_2')]).execute(search('null')),
    ).toEqual([]);
  });

  it('refuses a person who is not on the team', async () => {
    const refused = await searching([aFiledPattern('pattern_1', AT)], false)
      .execute(search('null'))
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(TranslatedDomainError);
    expect(
      refused instanceof TranslatedDomainError ? refused.refusal : null,
    ).toBeInstanceOf(NotOnTeamError);
  });
});
