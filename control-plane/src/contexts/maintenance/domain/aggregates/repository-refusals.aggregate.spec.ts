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
  it('keeps each refused repository until it was read, and when that last changed', () => {
    const both = none
      .answered({ read: [], refused: [API], at: FIRST })
      .answered({ read: [], refused: [DOCS], at: LATER });

    expect(both.repositories).toEqual([API, DOCS]);
    expect(both.changedAt).toEqual(LATER);

    const last = new Date(LATER.getTime() + 60_000);
    const read = both.answered({ read: [API, DOCS], refused: [], at: last });

    expect(read.repositories).toEqual([]);
    expect(read.changedAt).toEqual(last);
  });

  it('puts each change after the last, also when the clock is behind it', () => {
    const read = none
      .answered({ read: [], refused: [API], at: FIRST })
      .answered({ read: [API], refused: [], at: LATER });
    const next = new Date(LATER.getTime() + 1);

    for (const at of [FIRST, LATER]) {
      const again = read.answered({ read: [], refused: [API], at });

      expect(again.changedAt).toEqual(next);
      expect(again.changeFrom(read)).toEqual({
        kind: 'newly-refused',
        at: next,
      });
    }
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

    expect(api.changeFrom(none)).toEqual({ kind: 'newly-refused', at: FIRST });
    expect(both.changeFrom(api)).toEqual({ kind: 'newly-refused', at: LATER });
    expect(docs.changeFrom(both)).toEqual({ kind: 'nothing-new' });
    expect(
      docs.answered({ read: [DOCS], refused: [], at: LATER }).changeFrom(docs),
    ).toMatchObject({ kind: 'none-left' });
  });

  it('says that none was refused before or after a reading, which leaves none that was', () => {
    expect(
      none.answered({ read: [API], refused: [], at: FIRST }).changeFrom(none),
    ).toEqual({ kind: 'none-known' });
  });

  it('never comes back with the same repository twice, whatever the case of the name', () => {
    expect(() =>
      RepositoryRefusals.rehydrate({
        teamId: none.teamId,
        workspaceId: none.workspaceId,
        repositories: [API, Repository.of('Acme/API')],
        changedAt: FIRST,
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('never comes back with a repository and no time', () => {
    expect(() =>
      RepositoryRefusals.rehydrate({
        teamId: none.teamId,
        workspaceId: none.workspaceId,
        repositories: [API],
        changedAt: null,
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });
});
