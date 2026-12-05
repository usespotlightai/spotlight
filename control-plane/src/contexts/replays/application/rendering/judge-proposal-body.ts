import {
  clippedText,
  markdownText,
} from '@replays/application/rendering/markdown-text';
import type {
  AddedClaim,
  HardenedClaim,
  KeptClaim,
  RemovedClaim,
  ThemeRef,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';

const MAX_CLAIM = 400;

const MUST_HOLD_WHY =
  'A reason people send work back for is a deal-breaker, so a must-hold claim fails a run on its own, whatever the pass threshold; the threshold is read on the other claims.';

export interface JudgeProposalFacts {
  readonly stationKey: string;
  readonly lineKey: string;
  readonly added: readonly AddedClaim[];
  readonly removed: readonly RemovedClaim[];
  readonly kept: readonly KeptClaim[];
  readonly hardened: readonly HardenedClaim[];
  readonly before: CalibrationFigures;
  readonly after: CalibrationFigures;
  readonly standard: CalibrationStandard;
  readonly marked: number;
  readonly spent: string | null;
}

const percent = (share: number | null): string =>
  share === null ? 'not read' : `${Math.round(share * 100)}%`;

const quoted = (claim: string): string =>
  `“${markdownText(clippedText(claim, MAX_CLAIM))}”`;

const themeLine = (theme: ThemeRef): string =>
  `\`${markdownText(theme.key)}\`: ${markdownText(clippedText(theme.summary, MAX_CLAIM))} (${theme.corrections} corrections on ${theme.tasks} tasks)`;

const readingRows = (
  before: CalibrationFigures,
  after: CalibrationFigures,
  standard: CalibrationStandard,
): string =>
  [
    '| | With the station’s claims | With the proposed claims | Bar |',
    '|---|---|---|---|',
    `| Replays of first runs people accepted that succeed | ${percent(before.success)} (${before.succeeded} of ${before.runs}) | ${percent(after.success)} (${after.succeeded} of ${after.runs}) | at least ${percent(standard.minSuccess)} |`,
    `| Replays of first runs people sent back that succeed | ${percent(before.sentBackSuccess)} (${before.sentBackSucceeded} of ${before.sentBackRuns}) | ${percent(after.sentBackSuccess)} (${after.sentBackSucceeded} of ${after.sentBackRuns}) | at most ${percent(standard.maxSentBackSuccess)} |`,
    `| A/A discordance | ${percent(before.discordance)} (${before.discordantTasks} of ${before.pairedTasks} tasks) | ${percent(after.discordance)} (${after.discordantTasks} of ${after.pairedTasks} tasks) | at most ${percent(standard.maxDiscordance)} |`,
  ].join('\n');

export const keptLine = (kept: KeptClaim): string =>
  `${quoted(kept.claim)} stays. Replays of accepted work failed it ${kept.failed} times, but people now send work back for it: ${themeLine(kept.theme)}, since ${kept.since.toISOString().slice(0, 10)}. ${kept.olderRuns} of the ${kept.runs} accepted first runs it fails ran before that, so that history is older than the team's standard.`;

export const JudgeProposalBody = {
  titleOf(facts: Pick<JudgeProposalFacts, 'stationKey'>): string {
    return `${facts.stationKey}: judge claims the team checks`;
  },

  of(facts: JudgeProposalFacts): string {
    return [
      `Spotlight compared the \`${facts.stationKey}\` station's judge on the \`${facts.lineKey}\` line with what people decided on its first runs, and proposes these changes to the judge's claims. A person decides: merge to take them, or close to keep the judge as it is.`,
      ...(facts.added.length > 0
        ? [
            `## Claims to add\n\nThe judge passes work people sent back for these, and no claim checks them. ${MUST_HOLD_WHY}\n\n${facts.added
              .map(
                (each) =>
                  `- ${quoted(each.claim)}${each.mustHold ? ' (must hold)' : ''}\n${each.themes.map((theme) => `  - from ${themeLine(theme)}`).join('\n')}`,
              )
              .join('\n')}`,
          ]
        : []),
      ...(facts.hardened.length > 0
        ? [
            `## Claims to make must-hold\n\nThe judge checks these, but a run can fail one and still pass the threshold, and people send work back for them. ${MUST_HOLD_WHY}\n\n${facts.hardened
              .map(
                (each) =>
                  `- ${quoted(each.claim)}\n${each.themes.map((theme) => `  - from ${themeLine(theme)}`).join('\n')}`,
              )
              .join('\n')}`,
          ]
        : []),
      ...(facts.removed.length > 0
        ? [
            `## Claims to remove\n\nThe judge fails work people accepted on these, and no recurring correction asks for them:\n\n${facts.removed
              .map(
                (each) =>
                  `- ${quoted(each.claim)}: failed in ${each.failed} replays of accepted first runs`,
              )
              .join('\n')}`,
          ]
        : []),
      ...(facts.kept.length > 0
        ? [
            `## Claims kept\n\n${facts.kept.map((each) => `- ${keptLine(each)}`).join('\n')}`,
          ]
        : []),
      `## Evidence\n\nSpotlight judged the station's existing calibration replays again with the proposed claims: judge sessions only, no new agent runs${facts.marked > 0 ? `, ${facts.marked} runs marked on the added claims` : ''}${facts.spent === null ? '' : ` for ${facts.spent}`}. The reading moves toward live:\n\n${readingRows(facts.before, facts.after, facts.standard)}`,
      '## After merge\n\nThe judge changes, so the station calibrates again as usual, on new replays of the live config.',
    ].join('\n\n');
  },
};
