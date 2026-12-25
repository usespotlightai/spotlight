import type { OidcTrustSummaryResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { since } from '@/lib/since';
import type { TooltipNote } from '@/lib/tooltip-note';

export type OidcTrust = OidcTrustSummaryResponseDto;

export const describeIssued = (lastIssuedAt: string | null): string =>
  nonEmpty(lastIssuedAt)
    ? t('secrets.oidcTrust.issuedLastIssuedAt', {
        lastIssuedAt: since(lastIssuedAt),
      })
    : t('secrets.oidcTrust.neverIssuedAToken');

const exactly = (at: string): string =>
  formatDate(new Date(at), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export const trustNote = (trust: OidcTrust): TooltipNote => ({
  title: nonEmpty(trust.createdBy.name)
    ? t('secrets.oidcTrust.createdByName', { name: trust.createdBy.name })
    : t('secrets.oidcTrust.createdByADeletedAccount'),
  body: nonEmpty(trust.createdBy.name)
    ? t('secrets.oidcTrust.itsTokensActForThis')
    : t('secrets.oidcTrust.itsTokensActForThat'),
  rows: [
    [t('secrets.oidcTrust.created'), exactly(trust.createdAt)],
    ...(nonEmpty(trust.lastIssuedAt)
      ? [
          [
            t('secrets.oidcTrust.lastIssued'),
            exactly(trust.lastIssuedAt),
          ] as const,
        ]
      : []),
    [t('secrets.oidcTrust.issuer'), trust.issuer],
    [t('secrets.oidcTrust.subject'), trust.subject],
    ...Object.entries(trust.claims).map(
      ([name, value]) =>
        [t('secrets.oidcTrust.claimName', { name }), value] as const,
    ),
    [
      t('secrets.oidcTrust.tokenLifetime'),
      t('secrets.oidcTrust.minutes', { count: trust.lifetimeMinutes }),
    ],
  ],
});
