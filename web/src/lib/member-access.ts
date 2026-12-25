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

const countOf = (count: number, one: string): string =>
  count === 1 ? `1 ${one}` : `${count} ${one}s`;

const stillWork = (count: number, certain: boolean): string =>
  certain ? `still ${count === 1 ? 'works' : 'work'}` : 'may still work';

export const tokensHeading = (
  name: string,
  count: number,
  certain: boolean,
): string =>
  `${name} created ${countOf(count, 'token')} that ${stillWork(count, certain)}`;

export const trustsHeading = (name: string, count: number): string =>
  `${name} created ${countOf(count, 'OIDC trust')}`;

export const trustsAbout = (count: number): string =>
  count === 1
    ? 'It keeps giving tokens to this workload. Check that the workload is yours.'
    : 'They keep giving tokens to these workloads. Check that the workloads are yours.';

type ChangeWording = {
  readonly title: (name: string) => string;
  readonly description: string;
  readonly confirm: string;
  readonly busy: string;
  readonly done: (name: string) => string;
  readonly unanswered: (name: string) => string;
};

const CHANGE: Record<AccessChange, ChangeWording> = {
  suspend: {
    title: (name) => `Suspend ${name}?`,
    description:
      'They lose their own access at once. They stay in the members list with their teams and their work, and you can unsuspend them later.',
    confirm: 'Suspend',
    busy: 'Suspending…',
    done: (name) => `${name} is suspended`,
    unanswered: (name) => `${name} may or may not be suspended`,
  },
  'make-member': {
    title: (name) => `Make ${name} a member?`,
    description: 'They can no longer change the workspace’s configuration.',
    confirm: 'Change role',
    busy: 'Changing the role…',
    done: (name) => `${name} is a member now`,
    unanswered: () => 'the role may or may not have changed',
  },
};

export const wordingOf = (change: AccessChange): ChangeWording =>
  CHANGE[change];

export const describeUnanswered = (
  change: AccessChange,
  name: string,
): string =>
  `Sorry, no answer came, so ${CHANGE[change].unanswered(name)}. Try again.`;

export const confirmLabel = (
  change: AccessChange,
  revoked: number,
  changed: boolean,
): string => {
  if (changed) {
    return `Revoke ${countOf(revoked, 'token')}`;
  }

  return revoked === 0
    ? CHANGE[change].confirm
    : `${CHANGE[change].confirm} and revoke ${countOf(revoked, 'token')}`;
};

const NAMES = new Intl.ListFormat('en-GB', { type: 'conjunction' });

const namesOf = (names: readonly string[]): string => NAMES.format(names);

export const describeUnread = ({
  tokens,
  trusts,
}: UnreadAccess): string | null => {
  const unread = [
    ...(tokens ? ['tokens'] : []),
    ...(trusts ? ['OIDC trusts'] : []),
  ];

  return unread.length > 0
    ? `Sorry, the ${namesOf(unread)} couldn’t be checked.`
    : null;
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
  const one = tokens.length === 1;
  const works = stillWork(tokens.length, !unread.tokens);
  const next = tokens.some((each) => tried.has(each.id))
    ? 'Try again.'
    : `Revoke ${one ? 'it' : 'them'} too.`;

  return `${namesOf(tokens.map((each) => each.name))} ${works}. ${next}`;
};

const describeTrusts = (
  { trusts }: LeftAccess,
  { trustsRead }: BeforeRound,
): string => {
  const names = namesOf(trusts.map((each) => each.key));

  if (trusts.length === 1) {
    return `${trustsRead ? 'a new OIDC trust was created' : 'an OIDC trust they created still works'}: ${names}. Check it.`;
  }

  return `${trustsRead ? 'new OIDC trusts were created' : 'OIDC trusts they created still work'}: ${names}. Check them.`;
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
    ...(left.trusts.length > 0 ? [describeTrusts(left, before)] : []),
  ];

  return found.length > 0
    ? `${CHANGE[change].done(name)}, but ${found.join(' Also, ')}`
    : null;
};
