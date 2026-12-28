import { t } from '@/lib/i18n';
import { listOf } from '@/lib/list-format';
import type { WorkspaceInvite } from '@/lib/members';
import { nonEmpty } from '@/lib/non-empty';
import type { OidcTrust } from '@/lib/oidc-trust';
import type { WorkspaceToken } from '@/lib/token';

export type AccessChange = 'suspend' | 'make-member';

export type MadeAccess = {
  readonly tokens: readonly WorkspaceToken[];
  readonly trusts: readonly OidcTrust[];
  readonly invites: readonly WorkspaceInvite[];
};

/** What the dialog can revoke. */
export type RevocableAccess = Pick<MadeAccess, 'tokens' | 'invites'>;

export const NOTHING_TO_REVOKE: RevocableAccess = { tokens: [], invites: [] };

/** An admin invite gives access to everything, so it only stays if somebody unticks it. */
export const revokedByDefault = ({
  role,
}: Pick<WorkspaceInvite, 'role'>): boolean => role === 'admin';

/** Which of the lists could not be read. */
export type UnreadAccess = Readonly<Record<keyof MadeAccess, boolean>>;

export type LeftAccess = MadeAccess & {
  readonly unread: UnreadAccess;
  /** Invites that were accepted before they could be revoked. */
  readonly accepted: readonly WorkspaceInvite[];
};

export const nothingLeft = (left: LeftAccess): boolean =>
  left.tokens.length === 0 &&
  left.trusts.length === 0 &&
  left.invites.length === 0 &&
  left.accepted.length === 0 &&
  !left.unread.tokens &&
  !left.unread.trusts &&
  !left.unread.invites;

export const madeAccessOf = (
  personId: string,
  { tokens, trusts, invites }: MadeAccess,
  now = Date.now(),
): MadeAccess => ({
  tokens: tokens.filter(
    (each) =>
      each.issuedBy === personId &&
      (!nonEmpty(each.expiresAt) || new Date(each.expiresAt).getTime() > now),
  ),
  trusts: trusts.filter((each) => each.createdBy.id === personId),
  invites: invites.filter((each) => each.invitedBy?.id === personId),
});

export const withoutKnown = (
  found: MadeAccess,
  known: ReadonlySet<string>,
): MadeAccess => ({
  tokens: found.tokens.filter((each) => !known.has(each.id)),
  trusts: found.trusts.filter((each) => !known.has(each.id)),
  invites: found.invites.filter((each) => !known.has(each.id)),
});

export const tokensHeading = (
  name: string,
  count: number,
  certain: boolean,
): string =>
  certain
    ? t('members.memberAccess.tokensCreated', { name, count })
    : t('members.memberAccess.tokensCreatedUncertain', { name, count });

export const invitesHeading = (
  name: string,
  count: number,
  certain: boolean,
): string =>
  certain
    ? t('members.memberAccess.invitesSent', { name, count })
    : t('members.memberAccess.invitesSentUncertain', { name, count });

export const trustsHeading = (name: string, count: number): string =>
  t('members.memberAccess.trustsCreated', { name, count });

export const trustsAbout = (count: number): string =>
  t('members.memberAccess.checkWorkloads', { count });

type ChangeWording = {
  readonly title: (name: string) => string;
  readonly description: string;
  readonly confirm: string;
  readonly confirmAndRevoke: (count: number) => string;
  readonly confirmAndRevokeInvites: (count: number) => string;
  readonly confirmAndRevokeSelected: string;
  readonly busy: string;
  readonly done: (name: string) => string;
  readonly doneBut: (name: string, found: string) => string;
  readonly unanswered: (name: string) => string;
};

const CHANGE: Record<AccessChange, ChangeWording> = {
  suspend: {
    title: (name) => t('members.memberAccess.suspend.title', { name }),
    description: t('members.memberAccess.suspend.description'),
    confirm: t('members.memberAccess.suspend.confirm'),
    confirmAndRevoke: (count) =>
      t('members.memberAccess.suspend.confirmAndRevoke', { count }),
    confirmAndRevokeInvites: (count) =>
      t('members.memberAccess.suspend.confirmAndRevokeInvites', { count }),
    confirmAndRevokeSelected: t(
      'members.memberAccess.suspend.confirmAndRevokeSelected',
    ),
    busy: t('members.memberAccess.suspend.pending'),
    done: (name) => t('members.memberAccess.suspend.success', { name }),
    doneBut: (name, found) =>
      t('members.memberAccess.suspend.successWithRemaining', { name, found }),
    unanswered: (name) =>
      t('members.memberAccess.suspend.unanswered', { name }),
  },
  'make-member': {
    title: (name) => t('members.memberAccess.makeMember.title', { name }),
    description: t('members.memberAccess.makeMember.description'),
    confirm: t('members.memberAccess.makeMember.confirm'),
    confirmAndRevoke: (count) =>
      t('members.memberAccess.makeMember.confirmAndRevoke', { count }),
    confirmAndRevokeInvites: (count) =>
      t('members.memberAccess.makeMember.confirmAndRevokeInvites', { count }),
    confirmAndRevokeSelected: t(
      'members.memberAccess.makeMember.confirmAndRevokeSelected',
    ),
    busy: t('members.memberAccess.makeMember.pending'),
    done: (name) => t('members.memberAccess.makeMember.success', { name }),
    doneBut: (name, found) =>
      t('members.memberAccess.makeMember.successWithRemaining', {
        name,
        found,
      }),
    unanswered: () => t('members.memberAccess.makeMember.unanswered'),
  },
};

export const wordingOf = (change: AccessChange): ChangeWording =>
  CHANGE[change];

export const confirmLabel = (
  change: AccessChange,
  { tokens, invites }: RevocableAccess,
  changed: boolean,
): string => {
  const wording = CHANGE[change];

  if (tokens.length > 0 && invites.length > 0) {
    return changed
      ? t('members.memberAccess.revokeSelected')
      : wording.confirmAndRevokeSelected;
  }
  if (invites.length > 0) {
    return changed
      ? t('members.memberAccess.revokeInvites', { count: invites.length })
      : wording.confirmAndRevokeInvites(invites.length);
  }
  if (changed) {
    return t('members.memberAccess.revokeTokens', { count: tokens.length });
  }

  return tokens.length === 0
    ? wording.confirm
    : wording.confirmAndRevoke(tokens.length);
};

const UNREAD = {
  tokens: t('members.memberAccess.loadErrorSubject.tokens'),
  trusts: t('members.memberAccess.loadErrorSubject.trusts'),
  invites: t('members.memberAccess.loadErrorSubject.invites'),
} satisfies Record<keyof MadeAccess, string>;

export const describeUnread = (unread: UnreadAccess): string | null => {
  const missing = (['tokens', 'trusts', 'invites'] as const).filter(
    (each) => unread[each],
  );

  return missing.length === 0
    ? null
    : t('members.memberAccess.loadError', {
        what: listOf(missing.map((each) => UNREAD[each])),
      });
};

type BeforeRound = {
  /** The tokens and invites that were to be revoked in this round or an earlier one. */
  readonly tried: ReadonlySet<string>;
  /** Whether the trusts were read before, so that one found now is new. */
  readonly trustsRead: boolean;
};

const describeTokens = (
  { tokens, unread }: LeftAccess,
  { tried }: BeforeRound,
): string => {
  const count = tokens.length;
  const names = listOf(tokens.map((each) => each.name));
  const works = unread.tokens
    ? t('members.memberAccess.tokensMayStillWork', { names, count })
    : t('members.memberAccess.tokensStillWork', { names, count });
  const next = tokens.some((each) => tried.has(each.id))
    ? t('members.memberAccess.tryAgain')
    : t('members.memberAccess.revokeToo', { count });

  return `${works} ${next}`;
};

const describeTrusts = (
  { trusts }: LeftAccess,
  { trustsRead }: BeforeRound,
): string => {
  const named = {
    count: trusts.length,
    names: listOf(trusts.map((each) => each.key)),
  };

  return trustsRead
    ? t('members.memberAccess.newTrusts', named)
    : t('members.memberAccess.trustsStillWork', named);
};

const inviteNames = (invites: readonly WorkspaceInvite[]) => ({
  count: invites.length,
  emails: listOf(invites.map((each) => each.email)),
});

const describeInvites = (
  { invites, unread }: LeftAccess,
  { tried }: BeforeRound,
): string => {
  const named = inviteNames(invites);

  if (unread.invites) {
    return t('members.memberAccess.invitesMayStillWork', named);
  }

  return invites.some((each) => tried.has(each.id))
    ? t('members.memberAccess.invitesNotRevoked', named)
    : t('members.memberAccess.invitesStillWork', named);
};

/** What still works, or null when nothing is known to. */
export const describeLeft = (
  change: AccessChange,
  name: string,
  left: LeftAccess,
  before: BeforeRound,
): string | null => {
  const found = [
    ...(left.tokens.length > 0 ? [describeTokens(left, before)] : []),
    ...(left.invites.length > 0 ? [describeInvites(left, before)] : []),
    ...(left.accepted.length > 0
      ? [t('members.memberAccess.invitesAccepted', inviteNames(left.accepted))]
      : []),
    ...(left.trusts.length > 0 ? [describeTrusts(left, before)] : []),
  ];

  return found.length === 0
    ? null
    : CHANGE[change].doneBut(
        name,
        found.reduce((first, next) =>
          t('members.memberAccess.alsoFound', { first, next }),
        ),
      );
};
