import type { MemberResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export type Role = MemberResponseDto['role'];

export const nameOfRole: Record<Role, string> = {
  owner: t('members.role.owner'),
  admin: t('members.role.admin'),
  member: t('members.role.member'),
};

export const isAdmin = (role: Role): boolean =>
  role === 'owner' || role === 'admin';
