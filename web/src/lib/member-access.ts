import { t } from '@/lib/i18n';
import { listOf } from '@/lib/list-format';
import { nonEmpty } from '@/lib/non-empty';
import type { OidcTrust } from '@/lib/oidc-trust';
import type { WorkspaceToken } from '@/lib/token';

export type AccessChange = 'suspend' | 'make-member';

export type MadeAccess = {
  readonly tokens: readonly WorkspaceToken[];
  readonly trusts: readonly OidcTrust[];
};

/** Which of the two lists could not be read. */
export type UnreadAccess = {
  readonly tokens: boolean;
  readonly trusts: boolean;
};

export type LeftAccess = MadeAccess & { readonly unread: UnreadAccess };

export const nothingLeft = (left: LeftAccess): boolean =>
  left.tokens.length + left.trusts.length === 0 &&
  !left.unread.tokens &&
  !left.unread.trusts;

export const madeAccessOf = (
  personId: string,
  tokens: readonly WorkspaceToken[],
  trusts: readonly OidcTrust[],
  now = Date.now(),
): MadeAccess => ({
  tokens: tokens.filter(
    (each) =>
      each.issuedBy === personId &&
      (!nonEmpty(each.expiresAt) || new Date(each.expiresAt).getTime() > now),
  ),
  trusts: trusts.filter((each) => each.createdBy.id === personId),
});

export const withoutKnown = (
  found: MadeAccess,
  known: ReadonlySet<string>,
): MadeAccess => ({
  tokens: found.tokens.filter((each) => !known.has(each.id)),
  trusts: found.trusts.filter((each) => !known.has(each.id)),
});

export const tokensHeading = (
  name: string,
  count: number,
  certain: boolean,
): string =>
  certain
    ? t('members.memberAccess.tokensCreated', { name, count })
    : t('members.memberAccess.tokensCreatedUncertain', { name, count });

export const trustsHeading = (name: string, count: number): string =>
  t('members.memberAccess.trustsCreated', { name, count });

export const trustsAbout = (count: number): string =>
  t('members.memberAccess.checkWorkloads', { count });

type ChangeWording = {
  readonly title: (name: string) => string;
  readonly description: string;
  readonly confirm: string;
  readonly confirmAndRevoke: (count: number) => string;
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
  revoked: number,
  changed: boolean,
): string => {
  if (changed) {
    return t('members.memberAccess.revokeTokens', { count: revoked });
  }

  return revoked === 0
    ? CHANGE[change].confirm
    : CHANGE[change].confirmAndRevoke(revoked);
};

export const describeUnread = ({
  tokens,
  trusts,
}: UnreadAccess): string | null => {
  if (tokens && trusts) {
    return t('members.memberAccess.loadError');
  }
  if (tokens) {
    return t('members.memberAccess.tokensLoadError');
  }

  return trusts ? t('members.memberAccess.trustsLoadError') : null;
};

type BeforeRound = {
  /** The tokens that were to be revoked in this round or an earlier one. */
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

/** What still works, or null when nothing is known to. */
export const describeLeft = (
  change: AccessChange,
  name: string,
  left: LeftAccess,
  before: BeforeRound,
): string | null => {
  const tokens = left.tokens.length > 0 ? describeTokens(left, before) : null;
  const trusts = left.trusts.length > 0 ? describeTrusts(left, before) : null;
  const found =
    tokens !== null && trusts !== null
      ? t('members.memberAccess.tokensAndTrusts', { tokens, trusts })
      : (tokens ?? trusts);

  return found === null ? null : CHANGE[change].doneBut(name, found);
};
