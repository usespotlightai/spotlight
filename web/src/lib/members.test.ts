import { describe, expect, it } from 'vitest';

import {
  addableToTeam,
  describeOutcomes,
  inviteNote,
  inviteProblem,
  inviterNamed,
  memberNote,
  joiningAs,
  parseEmails,
  rolesOffered,
  sameAddress,
  showOf,
  suspendedMembers,
  visibleMembers,
  type WorkspaceMember,
} from '@/lib/members';
import { partial } from '@/test/partial';

const NOW = Date.parse('2026-10-10T12:00:00.000Z');

describe('parseEmails', () => {
  it('splits on commas, semicolons, spaces and new lines', () => {
    expect(parseEmails('a@x.io, b@x.io;c@x.io\nd@x.io  e@x.io').valid).toEqual([
      'a@x.io',
      'b@x.io',
      'c@x.io',
      'd@x.io',
      'e@x.io',
    ]);
  });

  it('keeps the first spelling of an address typed twice', () => {
    expect(parseEmails('Ada@x.io ada@X.io')).toEqual({
      valid: ['Ada@x.io'],
      invalid: [],
    });
  });

  it('tells addresses from what is not one', () => {
    expect(
      parseEmails('ada@x.io grace alan@ @x.io b@c a@b..io a@.b.io'),
    ).toEqual({
      valid: ['ada@x.io'],
      invalid: ['grace', 'alan@', '@x.io', 'b@c', 'a@b..io', 'a@.b.io'],
    });
  });

  it('rejects an address longer than 254 characters, as the server does', () => {
    const longest = `${'a'.repeat(245)}@acme.dev`;
    const tooLong = `${'a'.repeat(246)}@acme.dev`;

    expect(parseEmails(`${longest} ${tooLong}`)).toEqual({
      valid: [longest],
      invalid: [tooLong],
    });
  });

  it('finds nothing in blank text', () => {
    expect(parseEmails('  ,\n ')).toEqual({ valid: [], invalid: [] });
  });
});

describe('rolesOffered', () => {
  it('lists the current role with the ones it may become, highest first', () => {
    expect(rolesOffered('member', ['owner', 'admin'])).toEqual([
      'owner',
      'admin',
      'member',
    ]);
    expect(rolesOffered('owner', [])).toEqual(['owner']);
  });
});

describe('sameAddress', () => {
  it('ignores case and surrounding space', () => {
    expect(sameAddress(' Ada@Example.com', 'ada@example.COM')).toBe(true);
    expect(sameAddress('ada@example.com', 'grace@example.com')).toBe(false);
  });
});

describe('the members filter', () => {
  const people = [
    partial<WorkspaceMember>({ role: 'owner', suspendedAt: null }),
    partial<WorkspaceMember>({ role: 'admin', suspendedAt: null }),
    partial<WorkspaceMember>({ role: 'member', suspendedAt: null }),
  ];

  it('reads only the filters it knows', () => {
    expect(showOf(new URLSearchParams('show=admin'))).toBe('admin');
    expect(showOf(new URLSearchParams('show=invited'))).toBe('invited');
    expect(showOf(new URLSearchParams('show=nobody'))).toBeNull();
  });

  it('keeps suspended members out of the members', () => {
    const suspended = partial<WorkspaceMember>({
      role: 'admin',
      suspendedAt: '2026-11-01',
    });

    expect(visibleMembers([...people, suspended], null)).toHaveLength(3);
    expect(visibleMembers([...people, suspended], 'admin')).toEqual([
      { role: 'admin', suspendedAt: null },
    ]);
    expect(suspendedMembers([...people, suspended])).toEqual([suspended]);
  });

  it('shows everyone, one role, or no members at all for the invites', () => {
    expect(visibleMembers(people, null)).toHaveLength(3);
    expect(visibleMembers(people, 'admin')).toEqual([
      { role: 'admin', suspendedAt: null },
    ]);
    expect(visibleMembers(people, 'invited')).toBeNull();
  });
});

describe('addableToTeam', () => {
  const PLATFORM = { id: 'team_1', name: 'Platform' };
  const onIt = partial<WorkspaceMember>({
    id: 'user_1',
    teams: [PLATFORM],
    suspendedAt: null,
  });
  const free = partial<WorkspaceMember>({
    id: 'user_2',
    teams: [{ id: 'team_2', name: 'Growth' }],
    suspendedAt: null,
  });
  const suspended = partial<WorkspaceMember>({
    id: 'user_3',
    teams: [],
    suspendedAt: '2026-11-01',
  });

  it('offers who is not on the team yet, and nobody suspended', () => {
    expect(addableToTeam([onIt, free, suspended], 'team_1')).toEqual({
      addable: [free],
      onlySuspendedLeft: false,
    });
  });

  it('tells only suspended people being left from everyone being on the team', () => {
    expect(addableToTeam([onIt, suspended], 'team_1')).toEqual({
      addable: [],
      onlySuspendedLeft: true,
    });
    expect(
      addableToTeam([onIt, { ...suspended, teams: [PLATFORM] }], 'team_1'),
    ).toEqual({ addable: [], onlySuspendedLeft: false });
  });
});

const PLATFORM = { id: 'team_1', name: 'Platform' };

const INVITE = {
  status: 'pending',
  expiresAt: '2026-10-15T12:00:00.000Z',
  invitedBy: { id: 'user_1', name: 'Sam Rivera', image: null },
  role: 'admin',
  teams: [PLATFORM],
} as const;

describe('inviteProblem', () => {
  it('says when an invite is inactive or has expired', () => {
    expect(inviteProblem(INVITE, NOW)).toBeNull();
    expect(inviteProblem({ ...INVITE, status: 'stopped' }, NOW)).toBe(
      'Inactive',
    );
    expect(
      inviteProblem({ ...INVITE, expiresAt: '2026-10-09T12:00:00.000Z' }, NOW),
    ).toBe('Expired');
  });
});

describe('inviteNote', () => {
  const rows = (invite: Partial<Parameters<typeof inviteNote>[0]>) =>
    inviteNote({ ...INVITE, teams: [PLATFORM], ...invite }, NOW).rows;

  it('gives each fact a row', () => {
    expect(rows({})).toEqual([
      ['Expires', expect.stringMatching(/15/)],
      ['Invited by', 'Sam Rivera'],
      ['Teams', 'Platform'],
    ]);
  });

  it('says when it expired, and why it is inactive', () => {
    expect(rows({ expiresAt: '2026-10-09T12:00:00.000Z' })?.[0]).toEqual([
      'Expired',
      expect.stringMatching(/9/),
    ]);
    expect(rows({ status: 'stopped' })?.[0]).toEqual([
      'Inactive',
      'Inviter is no longer an admin',
    ]);
  });

  it('leaves out the teams and the inviter when there are none', () => {
    expect(rows({ teams: [], invitedBy: null })).toEqual([
      ['Expires', expect.stringMatching(/15/)],
    ]);
  });
});

describe('memberNote', () => {
  const email = 'sam@example.com';

  it('gives the address and the teams a row each', () => {
    expect(
      memberNote({ email, role: 'admin', teams: [PLATFORM] }).rows,
    ).toEqual([
      ['Email', email],
      ['Teams', 'Platform'],
    ]);
    expect(memberNote({ email, role: 'admin', teams: [] }).rows).toEqual([
      ['Email', email],
    ]);
  });

  it('names the role of a plain member, which the row leaves out', () => {
    expect(memberNote({ email, role: 'member', teams: [] }).rows).toEqual([
      ['Email', email],
      ['Role', 'Member'],
    ]);
  });
});

describe('joiningAs', () => {
  it('says the role and the teams joined', () => {
    expect(joiningAs('member', ['Platform'])).toBe(
      'You’ll join as a member of the Platform team.',
    );
    expect(joiningAs('admin', ['Platform', 'Growth'])).toBe(
      'You’ll join as an admin on the Platform and Growth teams.',
    );
    expect(joiningAs('member', [])).toBe(
      'You’ll join Spotlight as a workspace member.',
    );
  });
});

describe('inviterNamed', () => {
  it('names the inviter, or someone who has left once their account is gone', () => {
    expect(inviterNamed('Sam Rivera')).toBe('Sam Rivera');
    expect(inviterNamed(null)).toBe('Someone who has left');
  });
});

describe('describeOutcomes', () => {
  it('counts what happened to the addresses, leaving out what did not happen', () => {
    expect(
      describeOutcomes([
        { email: 'a@x.io', outcome: 'invited' },
        { email: 'b@x.io', outcome: 'invited' },
        { email: 'c@x.io', outcome: 'already-a-member' },
      ]),
    ).toBe('2 invited · 1 already in the workspace');
    expect(
      describeOutcomes([
        { email: 'a@x.io', outcome: 'resent' },
        { email: 'b@x.io', outcome: 'not-sent' },
      ]),
    ).toBe('1 resent · 1 not sent');
    expect(describeOutcomes([])).toBe('Invites');
  });
});
