import type { UserEmailResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { settingsPath } from '@/lib/settings';

export type UserEmail = UserEmailResponseDto;

export type UserEmailStatus = UserEmail['status'];

export const emailsPath = (slug: string): string =>
  `${settingsPath(slug)}/account/emails`;

export const verifyEmailPath = (token: string): string =>
  `/verify-email/${token}`;

export const statusOfEmail: Record<UserEmailStatus, string> = {
  verified: t('common.emails.status.verified'),
  pending: t('common.emails.status.pending'),
  expired: t('common.emails.status.expired'),
};
