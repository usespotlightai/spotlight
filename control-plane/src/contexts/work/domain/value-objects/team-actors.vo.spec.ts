import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { describe, expect, it } from 'vitest';

const LEON = UserId.of('user_leon');
const MAYA = UserId.of('user_maya');

describe('TeamActors', () => {
  const actors = TeamActors.of([MAYA]);

  it('counts an assignee who can act on the team, and no other', () => {
    expect(actors.assigneeWhoCounts(MAYA)).toEqual(MAYA);
    expect(actors.assigneeWhoCounts(LEON)).toBeNull();
    expect(actors.assigneeWhoCounts(null)).toBeNull();
  });

  it('stands in only for an assignee who cannot act', () => {
    expect(actors.standInFor(LEON)).toBe(true);
    expect(actors.standInFor(MAYA)).toBe(false);
    expect(actors.standInFor(null)).toBe(false);
  });

  it('is the same whatever the order and however often a person is named', () => {
    const both = TeamActors.of([MAYA, LEON, MAYA]);

    expect(both.equals(TeamActors.of([LEON, MAYA]))).toBe(true);
    expect(both.equals(actors)).toBe(false);
    expect(both.ids).toEqual(['user_leon', 'user_maya']);
    expect(TeamActors.nobody().ids).toEqual([]);
  });
});
