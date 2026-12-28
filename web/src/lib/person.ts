import { t } from '@/lib/i18n';

export type Person = {
  readonly id: string;
  readonly name: string;
  readonly image: string | null;
};

export const YOU = { name: t('common.person.you'), image: null } as const;
