import { RETRIED_WHILE_BLOCKED } from '@replays/application/rendering/search-result-notice';
import {
  reasonPointOf,
  shownReasonOf,
} from '@replays/application/rendering/shown-reason.text';
import type { RaisedCeiling } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const CEILING_NAMES: Record<RaisedCeiling, string> = {
  search: 'search',
  replay_check: 'replay check',
  search_month: 'monthly search',
};

const firstSentenceOf = (message: string): string => {
  const sentence = (message.split(/(?<=\.)\s/)[0] ?? message)
    .trim()
    .replace(/\.$/, '');

  return /^[A-Z][a-z]/.test(sentence)
    ? sentence.charAt(0).toLowerCase() + sentence.slice(1)
    : sentence;
};

// Why the pull request raising a ceiling was not opened, in one sentence.
export const ceilingRaiseFailedText = (
  reason: Pick<ConfigPullRequestReason, 'code' | 'message'> | null,
): string => {
  const shown = shownReasonOf(reason);

  return nonEmpty(shown)
    ? `Spotlight could not open the pull request: ${firstSentenceOf(shown)}.`
    : 'Spotlight could not open the pull request.';
};

// The notice a team gets while the pull request raising a ceiling waits for its file.
export const ceilingRaiseWaitsNotice = (
  ceiling: RaisedCeiling,
  reason: Pick<ConfigPullRequestReason, 'code' | 'message'>,
): { readonly headline: string; readonly points: readonly string[] } => ({
  headline: `The pull request to raise the ${CEILING_NAMES[ceiling]} ceiling waits for its file in the repository.`,
  points: [
    `Spotlight opens it once the file lets it. ${RETRIED_WHILE_BLOCKED}`,
    reasonPointOf(shownReasonOf(reason)),
  ],
});

// The notice a team gets when the pull request raising a ceiling was not opened.
export const ceilingRaiseFailedNotice = (
  ceiling: RaisedCeiling,
  reason: Pick<ConfigPullRequestReason, 'code' | 'message'>,
): { readonly headline: string; readonly points: readonly string[] } => ({
  headline: `Spotlight could not open the pull request to raise the ${CEILING_NAMES[ceiling]} ceiling.`,
  points: [
    reasonPointOf(shownReasonOf(reason)),
    'Propose it again on the page of the station, or raise the ceiling in Terraform.',
  ],
});
