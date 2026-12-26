import type { HarnessResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

export const DEFAULT_CHOICE = '__default';

export const capitalized = (word: string): string =>
  `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

export const chosen = (next: unknown): string =>
  String(next) === DEFAULT_CHOICE ? '' : String(next);

// A model the harness doesn't list, such as a Terraform alias like `opus`, reads as written; only no model is the default.
export const modelNameOf = (
  models: HarnessResponseDto['models'],
  model: string | null | undefined,
): string =>
  models.find((each) => each.id === model)?.name ??
  (nonEmpty(model) ? model : t('common.agentChoice.defaultModel'));

export const agentName = (
  offered: HarnessResponseDto | undefined,
  model: string,
  effort: string,
): string => {
  const modelName = nonEmpty(model)
    ? modelNameOf(offered?.models ?? [], model)
    : undefined;
  const efforts = offered?.efforts ?? [];
  const shownEffort = efforts.length > 0 && effort ? capitalized(effort) : '';

  return [
    offered?.name ?? t('common.agentChoice.noAgent'),
    modelName,
    shownEffort,
  ]
    .filter(Boolean)
    .join(' ');
};
