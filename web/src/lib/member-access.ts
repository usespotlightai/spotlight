import { nonEmpty } from '@/lib/non-empty';
import type { OidcTrust } from '@/lib/oidc-trust';
import type { WorkspaceToken } from '@/lib/token';

export type AccessChange = 'suspend' | 'make-member';

export type MadeAccess = {
  readonly tokens: readonly WorkspaceToken[];
  readonly trusts: readonly OidcTrust[];
};

export type LeftAccess = MadeAccess & { readonly checked: boolean };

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

export const tokensHeading = (name: string, count: number): string =>
  `${name} created ${countOf(count, 'token')} that still ${count === 1 ? 'works' : 'work'}`;

export const trustsHeading = (name: string, count: number): string =>
  `${name} created ${countOf(count, 'OIDC trust')}`;

type ChangeWording = {
  readonly title: (name: string) => string;
  readonly description: string;
  readonly confirm: string;
  readonly busy: string;
  readonly unchecked: string;
  readonly done: (name: string) => string;
};

const CHANGE: Record<AccessChange, ChangeWording> = {
  suspend: {
    title: (name) => `Suspend ${name}?`,
    description:
      'They lose their own access at once. They stay in the members list with their teams and their work, and you can unsuspend them later.',
    confirm: 'Suspend',
    busy: 'Suspending…',
    unchecked:
      'We could not check for tokens. After you suspend them, look in the token settings.',
    done: (name) => `${name} is suspended`,
  },
  'make-member': {
    title: (name) => `Make ${name} a member?`,
    description: 'They can no longer change the workspace’s configuration.',
    confirm: 'Make a member',
    busy: 'Changing the role…',
    unchecked:
      'We could not check for tokens. After you change the role, look in the token settings.',
    done: (name) => `${name} is a member now`,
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
    return `Revoke ${countOf(revoked, 'token')}`;
  }

  return revoked === 0
    ? CHANGE[change].confirm
    : `${CHANGE[change].confirm} and revoke ${countOf(revoked, 'token')}`;
};

const named = (names: readonly string[]): string =>
  names.length <= 1
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export const describeLeft = (
  change: AccessChange,
  name: string,
  left: LeftAccess,
): string => {
  const done = CHANGE[change].done(name);

  if (left.tokens.length > 0) {
    const names = named(left.tokens.map((each) => each.name));

    return `${done}, but ${names} still ${left.tokens.length === 1 ? 'works' : 'work'}. Try again.`;
  }

  return left.checked
    ? `${done}.`
    : `${done}. We could not check for tokens. Look in the token settings.`;
};
