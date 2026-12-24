import { RepositoryRefusals } from '@maintenance/domain/aggregates/repository-refusals.aggregate';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const FIRST = new Date('2026-12-23T10:00:00.000Z');
const LATER = new Date('2026-12-23T11:00:00.000Z');
const API = Repository.of('acme/api');
const DOCS = Repository.of('acme/docs');

const none = RepositoryRefusals.none({
  teamId: TeamId.of('team_1'),
  workspaceId: WorkspaceId.of('ws_1'),
});

describe('the repositories GitHub refuses a team', () => {
  it('keeps when the first was refused while another joins it', () => {
    const both = none
      .answered({ read: [], refused: [API], at: FIRST })
      .answered({ read: [], refused: [DOCS], at: LATER });

    expect(both.repositories).toEqual([API, DOCS]);
    expect(both.since).toEqual(FIRST);
  });

  it('refuses none once each was read, and starts anew at the next refusal', () => {
    const one = none
      .answered({ read: [], refused: [API, DOCS], at: FIRST })
      .answered({ read: [API], refused: [], at: LATER });
    const read = one.answered({ read: [DOCS], refused: [], at: LATER });

    expect(one.since).toEqual(FIRST);
    expect(read.since).toBeNull();
    expect(
      read.answered({ read: [], refused: [API], at: LATER }).since,
    ).toEqual(LATER);
  });

  it('counts one that GitHub refused in the same reading as refused', () => {
    expect(
      none.answered({ read: [API], refused: [API], at: FIRST }).repositories,
    ).toEqual([API]);
  });

  it('changes nothing when it learns nothing new, whatever the case of the name', () => {
    const refused = none.answered({ read: [], refused: [API], at: FIRST });

    expect(none.answered({ read: [API], refused: [], at: FIRST })).toBe(none);
    expect(
      refused.answered({
        read: [DOCS],
        refused: [Repository.of('Acme/API')],
        at: LATER,
      }),
    ).toBe(refused);
  });

  it('says whether a reading refused another repository, or left none', () => {
    const api = none.answered({ read: [], refused: [API], at: FIRST });
    const both = api.answered({ read: [], refused: [DOCS], at: LATER });
    const docs = both.answered({ read: [API], refused: [], at: LATER });

    expect(api.changeFrom(none)).toBe('newly-refused');
    expect(both.changeFrom(api)).toBe('newly-refused');
    expect(docs.changeFrom(both)).toBe('nothing-new');
    expect(
      docs.answered({ read: [DOCS], refused: [], at: LATER }).changeFrom(docs),
    ).toBe('none-left');
  });

  it('says that none was refused before or after a reading, which leaves none that was', () => {
    expect(
      none.answered({ read: [API], refused: [], at: FIRST }).changeFrom(none),
    ).toBe('none-known');
  });

  it('never comes back with the same repository twice, whatever the case of the name', () => {
    expect(() =>
      RepositoryRefusals.rehydrate({
        teamId: none.teamId,
        workspaceId: none.workspaceId,
        repositories: [API, Repository.of('Acme/API')],
        since: FIRST,
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('never comes back with a time and no repository', () => {
    expect(() =>
      RepositoryRefusals.rehydrate({
        teamId: none.teamId,
        workspaceId: none.workspaceId,
        repositories: [],
        since: FIRST,
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });
});
