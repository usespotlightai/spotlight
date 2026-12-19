import {
  clippedText,
  markdownText,
} from '@replays/application/rendering/markdown-text';
import type {
  AddedClaim,
  LoosenedClaim,
  ThemeRef,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';

const MAX_CLAIM = 400;

export interface JudgeDraftBodyFacts {
  readonly stationKey: string;
  readonly lineKey: string;
  readonly added: readonly AddedClaim[];
  readonly loosened: readonly LoosenedClaim[];
  readonly before: CalibrationFigures;
}

const quoted = (text: string): string =>
  `“${markdownText(clippedText(text, MAX_CLAIM))}”`;

const themeLine = (theme: ThemeRef): string =>
  `\`${markdownText(theme.key)}\`: ${markdownText(clippedText(theme.summary, MAX_CLAIM))} (${theme.corrections} corrections on ${theme.tasks} tasks)`;

// The config pull request of a draft a person took: what it changes and what it rests on, unproved on replays (R11-P2-93, R11-P2-97).
export const JudgeDraftBody = {
  of(facts: JudgeDraftBodyFacts): string {
    const { before } = facts;

    return [
      `Spotlight drafted this change to the \`${facts.stationKey}\` station's judge on the \`${facts.lineKey}\` line, and a person proposed it. Spotlight did not replay it. Merge to take it, or close to keep the judge as it is.`,
      ...(facts.added.length > 0
        ? [
            `## Claims to add\n\nThe judge passed ${before.sentBackSucceeded} of ${before.sentBackRuns} runs people sent back. Each claim must hold.\n\n${facts.added
              .map(
                (each) =>
                  `- ${quoted(each.claim)}\n${each.themes.map((theme) => `  - from ${themeLine(theme)}`).join('\n')}`,
              )
              .join('\n')}`,
          ]
        : []),
      ...(facts.loosened.length > 0
        ? [
            `## Claims to limit to the task\n\nThe judge failed ${before.runs - before.succeeded} of ${before.runs} replays of runs people accepted. Each claim then holds only where the task asks for it.\n\n${facts.loosened
              .map(
                (each) =>
                  `- ${quoted(each.claim)} becomes ${quoted(each.rewrite)}: failed on ${each.failed} accepted runs.\n${each.reasons.map((reason) => `  - The judge said: ${quoted(reason)}`).join('\n')}`,
              )
              .join('\n')}`,
          ]
        : []),
      '## After merge\n\nThe judge changes, so the station calibrates again as usual, on new replays of the live config.',
    ].join('\n\n');
  },
};
