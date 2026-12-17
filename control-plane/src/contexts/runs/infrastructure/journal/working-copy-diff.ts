import type { CheckoutDiff } from '@runs/application/contracts/run-journal.contract';
import { decoded } from '@runs/infrastructure/journal/journalled';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const checkoutDiffOf = (raw: unknown): CheckoutDiff | null =>
  typeof raw === 'object' &&
  raw !== null &&
  'path' in raw &&
  typeof raw.path === 'string' &&
  'diff' in raw &&
  typeof raw.diff === 'string' &&
  'changedLines' in raw &&
  typeof raw.changedLines === 'number' &&
  Number.isSafeInteger(raw.changedLines) &&
  raw.changedLines >= 0
    ? {
        path: raw.path,
        diff: raw.diff,
        changedLines: raw.changedLines,
        changedSinceStart:
          'changedSinceStart' in raw &&
          typeof raw.changedSinceStart === 'boolean'
            ? raw.changedSinceStart
            : null,
      }
    : null;

export const workingCopyDiffOf = (
  data: string | null | undefined,
): CheckoutDiff[] | null => {
  if (!nonEmpty(data)) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(decoded(data));

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      ('failed' in parsed && parsed.failed !== undefined) ||
      !('checkouts' in parsed) ||
      !Array.isArray(parsed.checkouts)
    ) {
      return null;
    }

    const checkouts = parsed.checkouts.map(checkoutDiffOf);

    return checkouts.every((each) => each !== null) ? checkouts : null;
  } catch {
    return null;
  }
};
