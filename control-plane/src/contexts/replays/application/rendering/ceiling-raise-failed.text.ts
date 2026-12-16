import type { RaisedCeiling } from '@replays/domain/value-objects/ceiling-raise.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const firstSentenceOf = (message: string): string => {
  const sentence = (message.split(/(?<=\.)\s/)[0] ?? message)
    .trim()
    .replace(/\.$/, '');

  return /^[A-Z][a-z]/.test(sentence)
    ? sentence.charAt(0).toLowerCase() + sentence.slice(1)
    : sentence;
};

// Why the pull request raising a ceiling was not opened, in one sentence.
export const ceilingRaiseFailedText = (message: string | null): string =>
  nonEmpty(message)
    ? `Spotlight could not open the pull request: ${firstSentenceOf(message)}.`
    : 'Spotlight could not open the pull request.';

// The notice a team gets when the pull request raising a ceiling was not opened.
export const ceilingRaiseFailedNotice = (input: {
  readonly ceiling: RaisedCeiling;
  readonly stationName: string | null;
  readonly message: string | null;
}): { readonly headline: string; readonly points: readonly string[] } => ({
  headline: `Sorry, the pull request raising the ${input.ceiling} ceiling${nonEmpty(input.stationName) ? ` of ${input.stationName}` : ''} could not be opened`,
  points: [ceilingRaiseFailedText(input.message)],
});
