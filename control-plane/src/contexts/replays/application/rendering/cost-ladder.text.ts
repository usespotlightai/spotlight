import type {
  LadderRung,
  RungState,
} from '@replays/domain/services/cost-ladder';

const RUNG_TEXT: Readonly<Record<RungState, string>> = {
  passed: 'passed.',
  failed: "didn't pass.",
  skipped: 'not tried, as a cheaper model passed.',
  replaying: 'replaying.',
  unproposed: 'not tried.',
};

// What each cheaper model a cost search tried came to, one short sentence each (R11-P2-75).
export const rungLinesOf = (rungs: readonly LadderRung[]): readonly string[] =>
  rungs.map((each) => `\`${each.model}\`: ${RUNG_TEXT[each.state]}`);

export const ladderSectionOf = (rungs: readonly LadderRung[]): string | null =>
  rungs.length === 0
    ? null
    : [
        '## Models tried',
        '',
        'The search tried cheaper models one at a time, cheapest first.',
        '',
        ...rungLinesOf(rungs).map((each) => `- ${each}`),
      ].join('\n');
