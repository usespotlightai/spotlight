import type { ChangeStack } from '@/lib/change-stack';
import { t } from '@/lib/i18n';

const UNNAMED = t('common.stackRepository.unnamedRepository');

export const repositoryOf = (stack: ChangeStack): string =>
  stack.repository ?? UNNAMED;
