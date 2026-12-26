import {
  clippedText,
  markdownText,
} from '@replays/application/rendering/markdown-text';
import {
  againstBar,
  barSaid,
} from '@replays/application/rendering/skip-advice';
import type {
  AddedClaim,
  HardenedClaim,
  KeptClaim,
  RemovedClaim,
  ThemeRef,
  TightenedClaim,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import { BlindLooseningHold } from '@replays/domain/services/blind-loosening-hold';
import type { ClaimEffect } from '@replays/domain/services/claim-change-selection';
import {
  agreementOf,
  type SelfAgreement,
  type SelfAgreementReading,
} from '@replays/domain/services/judge-self-agreement';
import {
  type CalibrationFigures,
  sidesReadOf,
} from '@replays/domain/services/replay-calibration';
import { JUDGE_UNSTABLE_BELOW } from '@replays/domain/services/set-health';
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
  readonly tightened: readonly TightenedClaim[];
  // Each change read alone; those not taken are left out.
  readonly effects: readonly ClaimEffect[];
  readonly before: CalibrationFigures;
  readonly after: CalibrationFigures;
  // How often the judge agreed with itself, where the proposal rewrites claims.
  readonly agreement: SelfAgreementReading | null;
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

const againstOf = (share: number | null, bar: number): string =>
  share === null ? 'not read' : againstBar(share, bar).figure;

const readingRows = (
  before: CalibrationFigures,
  after: CalibrationFigures,
  standard: CalibrationStandard,
): string =>
  [
    '| | With the station’s claims | With the proposed claims | Bar |',
    '|---|---|---|---|',
    `| Replays of first runs people accepted that succeed | ${againstOf(before.success, standard.minSuccess)} (${before.succeeded} of ${before.runs}) | ${againstOf(after.success, standard.minSuccess)} (${after.succeeded} of ${after.runs}) | at least ${barSaid(standard.minSuccess)} |`,
    `| ${after.sentBackMeasure === 'own-work' ? 'Work people sent back that the judge passes' : 'Replays of first runs people sent back that succeed'} | ${againstOf(before.sentBackSuccess, standard.maxSentBackSuccess)} (${before.sentBackSucceeded} of ${before.sentBackRuns}) | ${againstOf(after.sentBackSuccess, standard.maxSentBackSuccess)} (${after.sentBackSucceeded} of ${after.sentBackRuns}) | at most ${barSaid(standard.maxSentBackSuccess)} |`,
    `| A/A discordance | ${againstOf(before.discordance, standard.maxDiscordance)} (${before.discordantTasks} of ${before.pairedTasks} tasks) | ${againstOf(after.discordance, standard.maxDiscordance)} (${after.discordantTasks} of ${after.pairedTasks} tasks) | at most ${barSaid(standard.maxDiscordance)} |`,
  ].join('\n');

const flip = (
  label: string,
  before: number,
  after: number,
  of: number,
  unit: string,
): readonly string[] =>
  before === after ? [] : [`${label} ${before} → ${after} of ${of} ${unit}`];

// Which counts one change moves on its own.
const flipsOf = (
  before: CalibrationFigures,
  after: CalibrationFigures,
): string => {
  const flips = [
    ...flip(
      'accepted',
      before.succeeded,
      after.succeeded,
      after.runs,
      'succeed',
    ),
    ...flip(
      'sent back',
      before.sentBackSucceeded,
      after.sentBackSucceeded,
      after.sentBackRuns,
      'succeed',
    ),
    ...flip(
      'A/A',
      before.discordantTasks,
      after.discordantTasks,
      after.pairedTasks,
      'tasks discordant',
    ),
  ];

  return flips.length > 0 ? flips.join('; ') : 'changes no count';
};

const worseSidesOf = (
  before: CalibrationFigures,
  after: CalibrationFigures,
): readonly string[] => [
  ...((after.success ?? 1) < (before.success ?? 0)
    ? ['work people accepted']
    : []),
  ...((after.sentBackSuccess ?? 0) > (before.sentBackSuccess ?? 1)
    ? ['work people sent back']
    : []),
  ...((after.discordance ?? 0) > (before.discordance ?? 1)
    ? ['A/A discordance']
    : []),
];

const effectLine = (effect: ClaimEffect, before: CalibrationFigures): string =>
  `  - on its own: ${flipsOf(before, effect.after)}`;

const effectOf = (
  facts: Pick<JudgeProposalFacts, 'effects'>,
  claim: string,
  change: ClaimEffect['change'],
): ClaimEffect | undefined =>
  facts.effects.find((each) => each.claim === claim && each.change === change);

const CHANGE_VERBS: Readonly<Record<ClaimEffect['change'], string>> = {
  add: 'Add',
  harden: 'Make must-hold',
  remove: 'Remove',
  tighten: 'Reword',
  loosen: 'Limit',
};

const agreed = (agreement: SelfAgreement): string =>
  `${percent(agreementOf(agreement))} (${agreement.agreed} of ${agreement.compared})`;

const leftOutLine = (
  effect: ClaimEffect,
  before: CalibrationFigures,
): string => {
  const worse = worseSidesOf(before, effect.after);
  const steadiness =
    effect.change === 'tighten'
      ? 'the judge does not agree with itself more often with it, on its own or with the rewrites proposed'
      : 'it does not move the reading toward live, on its own or with the changes proposed';

  return `- ${CHANGE_VERBS[effect.change]} ${quoted(effect.claim)}: ${
    worse.length > 0
      ? `on its own it reads worse on ${worse.join(' and ')}`
      : steadiness
  } (${flipsOf(before, effect.after)}${
    effect.agreement
      ? `; it changed its result on ${effect.agreement.flips.before} → ${effect.agreement.flips.after} runs judged twice`
      : ''
  }).`;
};

const SHORT_CLAIM = 80;

const share = (count: number, of: number): string =>
  of > 0 ? percent(count / of) : 'not read';

// One row per rewrite, each read alone on the runs judged twice and marked twice.
const rewriteRows = (
  facts: Pick<JudgeProposalFacts, 'tightened' | 'effects' | 'before'>,
): string => {
  const rows = facts.tightened.flatMap((each) => {
    const effect = effectOf(facts, each.claim, 'tighten');
    const agreement = effect?.agreement;

    if (!effect || !agreement) {
      return [];
    }

    const { before } = facts;
    const { after } = effect;

    return [
      `| “${markdownText(clippedText(each.claim, SHORT_CLAIM))}” | ${agreement.flips.before} → ${agreement.flips.after} of ${agreement.before.compared} | ${agreed(agreement.before)} → ${agreed(agreement.after)} | ${share(before.succeeded, before.runs)} → ${share(after.succeeded, after.runs)} | ${share(before.sentBackSucceeded, before.sentBackRuns)} → ${share(after.sentBackSucceeded, after.sentBackRuns)} | ${share(before.discordantTasks, before.pairedTasks)} → ${share(after.discordantTasks, after.pairedTasks)} |`,
    ];
  });

  return rows.length > 0
    ? [
        '| Claim | Runs on which its result changed between two judgings | Judge gives the same verdict twice | Accepted first runs that succeed | Sent-back first runs that succeed | A/A discordance |',
        '|---|---|---|---|---|---|',
        ...rows,
      ].join('\n')
    : '';
};

const agreementLine = ({ before, after }: SelfAgreementReading): string => {
  const said = (agreement: SelfAgreement): string =>
    `${againstOf(agreementOf(agreement), JUDGE_UNSTABLE_BELOW)} (${agreement.agreed} of ${agreement.compared})`;

  return `The judge gave the same verdict twice for ${said(before)} of the runs it judged twice with the station's claims, and for ${said(after)} with the proposed ones; Spotlight needs at least ${barSaid(JUDGE_UNSTABLE_BELOW)}.`;
};

const SIDE_TASKS = [
  {
    side: 'accepted',
    of: 'uncorrectedTasks',
    noun: 'first runs people accepted',
  },
  {
    side: 'sent-back',
    of: 'sentBackTasks',
    noun: 'first runs people sent back',
  },
] as const;

// Where a proposal is held because it loosens the judge and read no work people sent back (R11-P3-20).
export const HELD_FOR_SENT_BACK =
  'Held: Spotlight read no work people sent back, so it can’t show the looser judge still fails it.';

// A change that removes claims loosens the judge: without work people sent back, nothing shows it still fails that work (R11-P3-20). Spotlight holds such a change; this says so on one a person sends anyway.
const unreadSentBackLine = (
  before: CalibrationFigures,
  removed: readonly RemovedClaim[],
): readonly string[] =>
  removed.length > 0 && !BlindLooseningHold.readsSentBack(before)
    ? [
        'Spotlight could not check that the judge still fails work people send back: it read none.',
      ]
    : [];

// A side with too few tasks does not decide the reading, but no proposed change makes it worse.
const thinLines = (
  before: CalibrationFigures,
  standard: CalibrationStandard,
): readonly string[] => {
  const read = sidesReadOf(before, standard);

  return SIDE_TASKS.filter(
    (each) => before[each.of] > 0 && !read.includes(each.side),
  ).map(
    (each) =>
      `The ${each.noun} are thin: ${before[each.of]} ${before[each.of] === 1 ? 'task' : 'tasks'}, and a side needs ${standard.minSideTasks} to decide the reading. Spotlight proposes no change that makes them worse, but reads too little there to say the judge tracks them.`,
  );
};

export const keptLine = (kept: KeptClaim): string =>
  `${quoted(kept.claim)} stays. Replays of accepted work failed it ${kept.failed} times, but people now send work back for it: ${themeLine(kept.theme)}, since ${kept.since.toISOString().slice(0, 10)}. ${kept.olderRuns} of the ${kept.runs} accepted first runs it fails ran before that, so that history is older than the team's standard.`;

const withEffect = (
  facts: Pick<JudgeProposalFacts, 'effects' | 'before'>,
  claim: string,
  change: ClaimEffect['change'],
): string => {
  const effect = effectOf(facts, claim, change);

  return effect ? `\n${effectLine(effect, facts.before)}` : '';
};

export const JudgeProposalBody = {
  titleOf(facts: Pick<JudgeProposalFacts, 'stationKey'>): string {
    return `${facts.stationKey}: judge claims the team checks`;
  },

  of(facts: JudgeProposalFacts): string {
    const leftOut = facts.effects.filter((each) => !each.taken);
    const thin = [
      ...unreadSentBackLine(facts.before, facts.removed),
      ...thinLines(facts.before, facts.standard),
    ];
    const rewrites = rewriteRows(facts);

    return [
      `Spotlight compared the \`${facts.stationKey}\` station's judge on the \`${facts.lineKey}\` line with what people decided on its first runs, and proposes these changes to the judge's claims. A person decides: merge to take them, or close to keep the judge as it is.`,
      ...(facts.added.length > 0
        ? [
            `## Claims to add\n\nThe judge passes work people sent back for these, and no claim checks them. ${MUST_HOLD_WHY}\n\n${facts.added
              .map(
                (each) =>
                  `- ${quoted(each.claim)}${each.mustHold ? ' (must hold)' : ''}\n${each.themes.map((theme) => `  - from ${themeLine(theme)}`).join('\n')}${withEffect(facts, each.claim, 'add')}`,
              )
              .join('\n')}`,
          ]
        : []),
      ...(facts.hardened.length > 0
        ? [
            `## Claims to make must-hold\n\nThe judge checks these, but a run can fail one and still pass the threshold, and people send work back for them. ${MUST_HOLD_WHY}\n\n${facts.hardened
              .map(
                (each) =>
                  `- ${quoted(each.claim)}\n${each.themes.map((theme) => `  - from ${themeLine(theme)}`).join('\n')}${withEffect(facts, each.claim, 'harden')}`,
              )
              .join('\n')}`,
          ]
        : []),
      ...(facts.removed.length > 0
        ? [
            `## Claims to remove\n\nThe judge fails work people accepted on these, and no recurring correction asks for them:\n\n${facts.removed
              .map(
                (each) =>
                  `- ${quoted(each.claim)}: failed in ${each.failed} replays of accepted first runs${withEffect(facts, each.claim, 'remove')}`,
              )
              .join('\n')}`,
          ]
        : []),
      ...(facts.tightened.length > 0
        ? [
            `## Claims to reword\n\nThe judge does not give the same verdict twice for the same run often enough, and these claims changed their result most often between two judgings of the same run. Each rewrite says what exactly must be present, and where, so the judge reads it the same way each time. Spotlight judged every run twice again with each rewrite on its own; the table reads each rewrite alone, before → after.\n\n${facts.tightened
              .map(
                (each) =>
                  `- ${quoted(each.claim)} becomes ${quoted(each.rewrite)}`,
              )
              .join('\n')}${rewrites ? `\n\n${rewrites}` : ''}`,
          ]
        : []),
      ...(leftOut.length > 0
        ? [
            `## Left out\n\nSpotlight proved these too, and leaves them out: a proposal makes no side worse, and takes a change only when it helps on its own.\n\n${leftOut.map((each) => leftOutLine(each, facts.before)).join('\n')}`,
          ]
        : []),
      ...(facts.kept.length > 0
        ? [
            `## Claims kept\n\n${facts.kept.map((each) => `- ${keptLine(each)}`).join('\n')}`,
          ]
        : []),
      `## Evidence\n\nSpotlight judged the station's existing calibration replays again with the proposed claims: judge sessions only, no new agent runs${facts.marked > 0 ? `, ${facts.marked} marks of the ${facts.tightened.length > 0 ? 'added and reworded' : 'added'} claims` : ''}${facts.spent === null ? '' : ` for ${facts.spent}`}. With the proposed changes, ${
        facts.added.length + facts.hardened.length + facts.removed.length > 0
          ? `the reading moves toward live and no side ${facts.before.sentBackTasks === 0 ? 'it read ' : ''}gets worse`
          : 'no side of the reading gets worse'
      }:\n\n${readingRows(facts.before, facts.after, facts.standard)}${facts.agreement ? `\n\n${agreementLine(facts.agreement)}` : ''}${thin.length > 0 ? `\n\n${thin.join('\n\n')}` : ''}`,
      '## After merge\n\nThe judge changes, so the station calibrates again as usual, on new replays of the live config.',
    ].join('\n\n');
  },
};
