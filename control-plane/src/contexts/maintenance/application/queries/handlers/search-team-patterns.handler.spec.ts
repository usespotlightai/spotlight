import type { PeoplePort } from '@maintenance/application/ports/people.port';
import { SearchTeamPatternsHandler } from '@maintenance/application/queries/handlers/search-team-patterns.handler';
import { SearchTeamPatternsQuery } from '@maintenance/application/queries/search-team-patterns.query';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { NotOnTeamError } from '@maintenance/domain/exceptions/not-on-team.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { InvalidSearchWordsError } from '@shared-kernel/domain/exceptions/invalid-search-words.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-01T10:00:00.000Z');

const searching = (
  patterns: readonly Pattern[],
  member = true,
  asked: unknown[][] = [],
) =>
  new SearchTeamPatternsHandler(
    new MaintenanceAccess(
      partial<PeoplePort>({
        viewerOf: async () =>
          member
            ? { workspaceId: WorkspaceId.of('ws_1'), by: UserId.of('user_1') }
            : null,
      }),
    ),
    partial<PatternRepository>({
      listedMatching: async (...args) => {
        asked.push(args);
        return [...patterns];
      },
    }),
  );

const search = (text: string) =>
  new SearchTeamPatternsQuery('team_1', 'user_1', text);

describe('searching the patterns of a team', () => {
  it('asks for the viewer’s listed matches, at most 10, and names each', async () => {
    const asked: unknown[][] = [];
    const found = await searching(
      [aFiledPattern('pattern_1', AT)],
      true,
      asked,
    ).execute(search('NULL settings'));

    expect(found).toEqual([
      {
        id: 'pattern_1',
        lineId: 'line_1',
        summary: 'Agents forget the null check on optional settings',
        state: 'filed',
      },
    ]);
    expect(asked).toEqual([
      [
        TeamId.of('team_1'),
        WorkspaceId.of('ws_1'),
        SearchWords.of('NULL settings'),
        10,
      ],
    ]);
  });

  it('refuses a blank search', async () => {
    const refused = await searching([])
      .execute(search('  '))
      .catch((error: unknown) => error);

    expect(
      refused instanceof TranslatedDomainError ? refused.refusal : refused,
    ).toBeInstanceOf(InvalidSearchWordsError);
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
