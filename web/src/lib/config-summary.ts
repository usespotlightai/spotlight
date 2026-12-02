import { nonEmpty } from '@/lib/non-empty';
import {
  CHANGED_WITHIN,
  type ConfigChange,
  partLabelOf,
  shownValue,
} from '@/lib/station-config';

const MAX_SHOWN_VALUE = 80;

const shownInSummary = (
  part: ConfigChange['part'],
  value: string | null,
): string | null => {
  const shown = shownValue(part, value);

  return nonEmpty(shown) &&
    shown.length <= MAX_SHOWN_VALUE &&
    !shown.includes('\n')
    ? shown
    : null;
};

const namedPhraseOf = (change: ConfigChange, name: string): string => {
  const label = `${partLabelOf(change.part)} ${name}`;
  const within = CHANGED_WITHIN[change.part];

  return change.kind === 'changed' && nonEmpty(within)
    ? `${label}: ${within}`
    : `${label} ${change.kind}`;
};

const valuePhraseOf = (change: ConfigChange): string => {
  const label = partLabelOf(change.part);
  const was = shownInSummary(change.part, change.was);
  const now = shownInSummary(change.part, change.now);

  if (change.kind === 'changed' && nonEmpty(was) && nonEmpty(now)) {
    return `${label} changed from ${was} to ${now}`;
  }

  if (change.kind === 'added' && nonEmpty(now)) {
    return `${label} set to ${now}`;
  }

  if (change.kind === 'removed' && nonEmpty(was)) {
    return `${label} ${was} removed`;
  }

  return `${label} ${change.kind}`;
};

/** One change in plain words: what part changed, and from what to what when the values are short enough to read in a line. */
export const changePhraseOf = (change: ConfigChange): string =>
  nonEmpty(change.name)
    ? namedPhraseOf(change, change.name)
    : valuePhraseOf(change);

/** Every change of a config in one line of plain words; the full diff is the config plan. */
export const configSummaryOf = (changes: readonly ConfigChange[]): string =>
  changes.map(changePhraseOf).join('; ');
