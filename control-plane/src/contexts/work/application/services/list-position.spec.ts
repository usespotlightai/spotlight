import {
  ListPosition,
  rightsOf,
} from '@work/application/services/list-position';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { describe, expect, it } from 'vitest';

const standing = (actsOnTeam: boolean, memberOfTeam: boolean) =>
  rightsOf(TeamStanding.of({ seesTeam: true, actsOnTeam, memberOfTeam }));

const at = (layout: string, rights: string) =>
  ListPosition.at([12, 7], [layout, rights]);

describe('ListPosition', () => {
  it('reads back what it writes', () => {
    const position = at('ab12', 'member');
    const read = ListPosition.parse(position.toString());

    expect(read?.sequences).toEqual([12, 7]);
    expect(read?.drawnAs(position)).toBe(true);
  });

  it.each([null, '', '12', '-1.ab12', '12-.ab12', '12.', '12.ab12.', '12.AB'])(
    'refuses %j',
    (written) => {
      expect(ListPosition.parse(written)).toBeNull();
    },
  );

  it('tells a list drawn with other lines or other rights apart', () => {
    const position = at('ab12', standing(true, true));

    expect(position.drawnAs(at('cd34', standing(true, true)))).toBe(false);
    expect(position.drawnAs(at('ab12', standing(true, false)))).toBe(false);
    expect(position.drawnAs(at('ab12', standing(false, false)))).toBe(false);
  });
});
