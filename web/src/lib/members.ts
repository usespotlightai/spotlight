import type {
  InviteOutcomeResponseDto,
  TeamReferenceResponseDto,
  WorkspaceInviteResponseDto,
  WorkspaceMemberResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { listOf } from '@/lib/list-format';
import { nameOfRole, type Role } from '@/lib/role';
import { settingsPath } from '@/lib/settings';
import type { TooltipNote } from '@/lib/tooltip-note';

export type WorkspaceMember = WorkspaceMemberResponseDto;

export type WorkspaceInvite = WorkspaceInviteResponseDto;

export type InviteRole = WorkspaceInvite['role'];

export type InviteOutcome = InviteOutcomeResponseDto;

export const membersPath = (slug: string): string =>
  `${settingsPath(slug)}/members`;

export const INVITE_ROLES: readonly { value: InviteRole; label: string }[] = [
  { value: 'admin', label: nameOfRole.admin },
  { value: 'member', label: nameOfRole.member },
];

export const USUAL_INVITE_ROLE: InviteRole = 'member';

const ROLE_ORDER: readonly Role[] = ['owner', 'admin', 'member'];

export const rolesOffered = (
  role: Role,
  assignableRoles: readonly Role[],
): Role[] => {
  const offered = new Set<Role>([role, ...assignableRoles]);

  return ROLE_ORDER.filter((each) => offered.has(each));
};

const ADDRESS = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

const LONGEST_ADDRESS = 254;

export const MAX_INVITED_AT_ONCE = 50;

export const isEmailAddress = (text: string): boolean =>
  text.length <= LONGEST_ADDRESS && ADDRESS.test(text);

type ParsedEmails = {
  readonly valid: string[];
  readonly invalid: string[];
};

export const parseEmails = (text: string): ParsedEmails => {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];

  for (const each of text.split(/[\s,;]+/)) {
    const address = each.trim();
    const key = address.toLowerCase();

    if (address.length === 0 || seen.has(key)) {
      continue;
    }

    seen.add(key);
    (isEmailAddress(address) ? valid : invalid).push(address);
  }

  return { valid, invalid };
};

export const OUTCOME_LABELS: Record<InviteOutcome['outcome'], string> = {
  invited: t('members.members.outcome.invited'),
  resent: t('members.members.outcome.resent'),
  'already-a-member': t('members.members.outcome.alreadyMember'),
  'not-sent': t('members.members.outcome.notSent'),
};

const OUTCOME_COUNTS: readonly [
  InviteOutcome['outcome'],
  (count: number) => string,
][] = [
  ['invited', (count) => t('members.members.outcomeCount.invited', { count })],
  ['resent', (count) => t('members.members.outcomeCount.resent', { count })],
  [
    'already-a-member',
    (count) => t('members.members.outcomeCount.alreadyMember', { count }),
  ],
  ['not-sent', (count) => t('members.members.outcomeCount.notSent', { count })],
];

export const describeOutcomes = (outcomes: readonly InviteOutcome[]): string =>
  OUTCOME_COUNTS.flatMap(([outcome, counted]) => {
    const count = outcomes.filter((each) => each.outcome === outcome).length;
    return count > 0 ? [counted(count)] : [];
  }).join(' · ') || t('members.members.invites');

export const describeTeams = (
  teams: readonly TeamReferenceResponseDto[],
): string =>
  teams.length === 0
    ? t('members.members.noTeam')
    : teams.map((each) => each.name).join(', ');

export const inviterNamed = (name: string | null | undefined): string =>
  name ?? t('members.members.unknownInviter');

export const sameAddress = (one: string, other: string): boolean =>
  one.trim().toLowerCase() === other.trim().toLowerCase();

export type MemberChange = 'unsuspend' | 'leave' | 'lower-own-role';

export const MEMBER_SHOWS = [
  { value: 'owner', label: t('members.members.show.owner') },
  { value: 'admin', label: t('members.members.show.admin') },
  { value: 'member', label: t('members.members.show.member') },
  { value: 'invited', label: t('members.members.show.invited') },
] as const;

export type MemberShow = (typeof MEMBER_SHOWS)[number]['value'];

export const SHOW_PARAM = 'show';

export const showOf = (params: URLSearchParams): MemberShow | null => {
  const shown = params.get(SHOW_PARAM);

  return MEMBER_SHOWS.find((each) => each.value === shown)?.value ?? null;
};

export const visibleMembers = (
  members: readonly WorkspaceMember[],
  show: MemberShow | null,
): WorkspaceMember[] | null => {
  if (show === 'invited') {
    return null;
  }

  const active = members.filter((each) => each.suspendedAt === null);

  return show === null ? active : active.filter((each) => each.role === show);
};

export const suspendedMembers = (
  members: readonly WorkspaceMember[],
): WorkspaceMember[] => members.filter((each) => each.suspendedAt !== null);

type AddableMembers = {
  readonly addable: WorkspaceMember[];
  readonly onlySuspendedLeft: boolean;
};

export const addableToTeam = (
  members: readonly WorkspaceMember[],
  teamId: string | undefined,
): AddableMembers => {
  const others = members.filter(
    (member) => !member.teams.some((team) => team.id === teamId),
  );
  const addable = others.filter((member) => member.suspendedAt === null);

  return {
    addable,
    onlySuspendedLeft: addable.length === 0 && others.length > 0,
  };
};

export const showsInvites = (show: MemberShow | null): boolean =>
  show === null || show === 'invited';

// Most people are plain members, so only another role shows.
export const shownRole = (role: Role): string | null =>
  role === 'member' ? null : nameOfRole[role];

type Rows = NonNullable<TooltipNote['rows']>;

const teamRows = (teams: readonly TeamReferenceResponseDto[]): Rows =>
  teams.length > 0 ? [[t('members.members.teams'), describeTeams(teams)]] : [];

// Only the role that the row itself leaves out.
const roleRows = (role: Role): Rows =>
  shownRole(role) === null
    ? [[t('members.members.role'), nameOfRole[role]]]
    : [];

export const memberNote = ({
  email,
  role,
  teams,
}: Pick<WorkspaceMember, 'email' | 'role' | 'teams'>): TooltipNote => ({
  rows: [
    [t('members.members.email'), email],
    ...roleRows(role),
    ...teamRows(teams),
  ],
});

const hasExpired = (expiresAt: string, now: number): boolean =>
  new Date(expiresAt).getTime() <= now;

// Why somebody must send an invite again, or null while it works.
export const inviteProblem = (
  { status, expiresAt }: Pick<WorkspaceInvite, 'status' | 'expiresAt'>,
  now = Date.now(),
): string | null => {
  if (status === 'stopped') {
    return t('members.members.inviteStopped');
  }

  return hasExpired(expiresAt, now) ? t('members.members.expired') : null;
};

export const inviteNote = (
  {
    status,
    expiresAt,
    invitedBy,
    role,
    teams,
  }: Pick<
    WorkspaceInvite,
    'status' | 'expiresAt' | 'invitedBy' | 'role' | 'teams'
  >,
  now = Date.now(),
): TooltipNote => ({
  rows: [
    status === 'stopped'
      ? [
          t('members.members.inviteStopped'),
          t('members.members.inviterNotAdmin'),
        ]
      : [
          hasExpired(expiresAt, now)
            ? t('members.members.expired')
            : t('members.members.expires'),
          formatDate(new Date(expiresAt), { month: 'short', day: 'numeric' }),
        ],
    ...(invitedBy
      ? [[t('members.members.invitedBy'), invitedBy.name] as const]
      : []),
    ...roleRows(role),
    ...teamRows(teams),
  ],
});

export const joiningAs = (
  role: InviteRole,
  teamNames: readonly string[],
): string => {
  if (teamNames.length === 0) {
    return role === 'admin'
      ? t('members.members.joinAsAdmin')
      : t('members.members.joinAsMember');
  }

  const on = { count: teamNames.length, teams: listOf(teamNames) };

  return role === 'admin'
    ? t('members.members.joinTeamsAsAdmin', on)
    : t('members.members.joinTeamsAsMember', on);
};
