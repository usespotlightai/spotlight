import type { WorkspaceTokenResourceResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';

export type WorkspaceToken = WorkspaceTokenResourceResponseDto;

export type TokenScope = WorkspaceToken['scopes'][number];

export type TokenLevel = Extract<TokenScope, 'read' | 'plan' | 'configure'>;

export type TokenGrant = Exclude<TokenScope, TokenLevel>;

export type TokenSpec = {
  readonly name: string;
  readonly description: string;
  readonly scopes: TokenScope[];
  readonly expiresAt: string | null;
};

type ScopeOption<T extends TokenScope> = {
  readonly id: T;
  readonly label: string;
  readonly description: string;
};

export const TOKEN_LEVELS: readonly ScopeOption<TokenLevel>[] = [
  {
    id: 'read',
    label: t('tokens.token.level.read'),
    description: t('tokens.token.levelDescription.read'),
  },
  {
    id: 'plan',
    label: t('tokens.token.level.plan'),
    description: t('tokens.token.levelDescription.plan'),
  },
  {
    id: 'configure',
    label: t('tokens.token.level.configure'),
    description: t('tokens.token.levelDescription.configure'),
  },
];

export const GRANTS: readonly ScopeOption<TokenGrant>[] = [
  {
    id: 'secrets',
    label: t('tokens.token.grant.secrets'),
    description: t('tokens.token.grantDescription.secrets'),
  },
  {
    id: 'runners',
    label: t('tokens.token.grant.runners'),
    description: t('tokens.token.grantDescription.runners'),
  },
  {
    id: 'trusts',
    label: t('tokens.token.grant.trusts'),
    description: t('tokens.token.grantDescription.trusts'),
  },
];

const SCOPES: readonly ScopeOption<TokenScope>[] = [...TOKEN_LEVELS, ...GRANTS];

export const scopesOf = (
  level: TokenLevel,
  grants: ReadonlySet<TokenGrant>,
): TokenScope[] => [
  level,
  ...GRANTS.filter((each) => grants.has(each.id)).map((each) => each.id),
];

export const describeScopes = (scopes: readonly string[]): string => {
  const granted = new Set<string>(scopes);

  return SCOPES.filter((each) => granted.has(each.id))
    .map((each) => each.label)
    .join(', ');
};

export const LIFETIMES = [
  { value: '30', label: t('tokens.token.days', { count: 30 }) },
  { value: '90', label: t('tokens.token.days', { count: 90 }) },
  { value: '365', label: t('tokens.token.years', { count: 1 }) },
] as const;

export const USUAL_LIFETIME = '90';

const DAY = 24 * 60 * 60 * 1000;

export const expiryAfter = (
  days: string | null,
  now = Date.now(),
): string | null =>
  days === null ? null : new Date(now + Number(days) * DAY).toISOString();

const dayOf = (at: Date, now: number): string =>
  formatDate(at, {
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: 'numeric' as const }),
  });

export const describeCreated = (issuedAt: string, now = Date.now()): string =>
  t('tokens.token.created', { date: dayOf(new Date(issuedAt), now) });

export const describeExpiry = (
  expiresAt: string | null,
  now = Date.now(),
): string => {
  if (expiresAt === null) {
    return t('tokens.token.noExpiry');
  }

  const expires = new Date(expiresAt);

  return expires.getTime() <= now
    ? t('tokens.token.expired')
    : t('tokens.token.expires', { expires: dayOf(expires, now) });
};
