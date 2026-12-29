import type { TaskRow, TaskSide } from '@replays/application/dto/task-rows.dto';
import {
  CONFIRMED_AFTER_MERGE,
  NARROW_WAIT,
} from '@replays/application/rendering/after-merge.text';
import {
  type CheckedCandidate,
  flagsOf,
  observabilityLine,
} from '@replays/application/rendering/candidate-checks.text';
import { proofLinesOf } from '@replays/application/rendering/candidate-proof.text';
import { ladderSectionOf } from '@replays/application/rendering/cost-ladder.text';
import {
  cutHunk,
  type DiffHunk,
  type DiffLine,
  diffHunks,
  lineDiff,
} from '@replays/application/rendering/line-diff';
import {
  clippedText,
  markdownText,
} from '@replays/application/rendering/markdown-text';
import type { LadderRung } from '@replays/domain/services/cost-ladder';
import { leftToAPerson } from '@replays/domain/services/hiding-checks';
import type { ObservabilityCheck } from '@replays/domain/services/observability-guard';
import type { CanaryRoute } from '@replays/domain/value-objects/canary-route';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import {
  type ClaimMarks,
  ONE_CLAIM_MARK,
} from '@replays/domain/value-objects/judging-attempt';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

interface ShownInterval {
  readonly low: number;
  readonly high: number;
}

interface ShownGain {
  readonly gain: number;
  readonly low: number;
  readonly high: number;
  readonly significance: 'better' | 'worse' | 'within-noise';
  readonly minGain: number;
  readonly tasks: number;
}

interface ShownPairs {
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
}

interface PickedScores {
  readonly searchScore: number | null;
  readonly searchInterval: ShownInterval | null;
  readonly heldOutScore: number | null;
  readonly heldOutInterval: ShownInterval | null;
  readonly costPerRun: number | null;
}

interface ShownChange {
  readonly part: string;
  readonly name: string | null;
  readonly kind: 'added' | 'removed' | 'changed';
  readonly was: string | null;
  readonly now: string | null;
}

interface SearchFacts {
  readonly trigger:
    | 'schedule'
    | 'alert'
    | 'request'
    | 'pattern'
    | 'pattern-request';
  readonly iterations: number;
  readonly reflections: number;
  readonly maxIterations: number;
  readonly perIteration: number;
  readonly spent: number;
  // Spent by the replays of a gate reopened after the search ended, which run on money of their own beyond the ceiling.
  readonly spentBeyondCeiling: number;
  readonly ceiling: number;
  readonly agent: {
    readonly harness: string;
    readonly model: string | null;
    readonly effort: string | null;
  } | null;
  readonly setRuns: number;
  readonly refreshedAt: Date | null;
  readonly spread: number | null;
  // The live config's A/A discordance from the station's calibration, once measured.
  readonly discordance: number | null;
  // Set when the station is calibrated with a caveat.
  readonly caveat?: string | null;
  readonly minGain: number;
}

type DriftValue = string | number | boolean | null | readonly DriftValue[];

// A field the change leaves alone whose value in the file is not the live one the search started from.
interface ShownDrift {
  readonly field: string;
  readonly values: {
    readonly applied: DriftValue;
    readonly inFile: DriftValue;
  } | null;
}

export interface ConfigPullRequestFacts {
  readonly objective: SearchObjective;
  readonly stationKey: string;
  readonly lineKey: string;
  readonly candidateName: string;
  readonly hypothesis: string | null;
  readonly unchecked: readonly string[];
  readonly drifted: readonly ShownDrift[];
  readonly changes: readonly ShownChange[];
  readonly candidate: PickedScores;
  readonly seed: PickedScores;
  readonly currency: string;
  readonly searchedTasks: number;
  readonly heldOutTasks: number;
  readonly regressions: {
    readonly searched: number | null;
    readonly heldOut: number | null;
    readonly total: number | null;
  };
  readonly maxRegressions: number | null;
  readonly exceedsRegressionLimit: boolean;
  readonly limitSizedToNoise: boolean;
  readonly gains: {
    readonly searched: ShownGain | null;
    readonly heldOut: ShownGain | null;
  };
  readonly pairs: {
    readonly searched: ShownPairs | null;
    readonly heldOut: ShownPairs | null;
  };
  readonly overfit: 'likely' | 'too-few-held-out' | null;
  readonly heldOutPending: boolean;
  readonly tasks: {
    readonly searched: readonly TaskRow[];
    readonly heldOut: readonly TaskRow[];
  };
  readonly search: SearchFacts;
  readonly found: readonly string[];
  readonly checks: CheckedCandidate;
  readonly proof: CandidateProof | null;
  // The pattern no replay can show, when the search only proposed a change for a canary, and how the change goes on without that proof.
  readonly forCanary: {
    // Absent when it goes on only because gate (b) had too few held-out tasks to tell (R10-31).
    readonly shows: string | null;
    readonly route: CanaryRoute;
    // What the seed showed, when it replayed the pattern's tasks at a quiet station before sending it on to a canary.
    readonly seeded?: string | null;
    // The station's replays do not track live work, so only a low-risk change went on (R11-P2-61).
    readonly replaysUntrusted?: boolean;
  } | null;
  // The claim a judge marked on the replays, when the pattern is one of corrections.
  readonly judgedClaim?: string | null;
  // How many times it marked each run; two on searches started before R11-P1-78.
  readonly claimMarks?: ClaimMarks | null;
  // The cheaper models a cost search tried, cheapest first (R11-P2-75).
  readonly ladder?: readonly LadderRung[];
}

const daysOf = (days: number | null): string =>
  days === null ? 'over a year' : `about ${plural(days, 'day')}`;

const noCanaryAs = ({
  because,
  days,
}: Extract<CanaryRoute, { kind: 'person' }>): string => {
  switch (because) {
    case 'canary-off':
      return 'the line runs no canaries at this station, or the station has no spending ceiling for one.';
    case 'undecidable':
      return `at this station's volume one would need ${daysOf(days)} to decide, longer than the line's canary window.`;
    case 'other-commit':
      return 'the latest commit of this pull request is not the one Spotlight wrote, so one would not test what you merge.';
  }
};

const UNPROVABLE =
  "so it replayed the change only on the station's other tasks, to bound how much success it could lose there.";

const UNTRUSTED =
  "Replays here don't track live work, so they can't prove this low-risk change, which only removes skills or tools no run used.";

const UNTOLD =
  "Not enough held-out tasks to tell whether it lowers the station's success.";

const removedSkillsOf = (facts: ConfigPullRequestFacts): string => {
  const names = facts.changes.flatMap((each) =>
    nonEmpty(each.name) ? [inline(each.name)] : [],
  );

  return names.length === 1
    ? `an unused skill, ${names.join('')}, which no run used`
    : `${plural(names.length, 'unused skill')}, ${names.join(', ')}, which no run used`;
};

const forCanaryOf = (facts: ConfigPullRequestFacts): string | null => {
  if (!facts.forCanary) {
    return null;
  }

  const { shows, route, seeded, replaysUntrusted } = facts.forCanary;
  const pattern = replaysUntrusted
    ? UNTRUSTED
    : shows === null
      ? UNTOLD
      : nonEmpty(seeded)
        ? `No replay can prove a fix for the pattern it was asked to fix (${defused(shows)}) at this station's volume. ${seeded} Too few new tasks come here in time to gate a fix on either, so it bounded how much success the change could lose on the station's other tasks.`
        : `No replay can prove a fix for the pattern it was asked to fix (${defused(shows)}), ${UNPROVABLE}`;

  switch (route.kind) {
    case 'canary':
      return `Spotlight proposes it for a canary. ${pattern} Spotlight now runs it as a canary on a share of the station's live tasks, which should decide in ${daysOf(route.days)} at this station's volume. Spotlight never merges it by itself: merge it once the canary passes.`;
    case 'unused-removal':
      return [
        `Spotlight recommends merging it: it removes ${removedSkillsOf(facts)} over the evidence window, and its loss in success on the station's other tasks stayed bounded below the line's margin (gate (b)).`,
        `No canary runs: at this station's volume one would need ${daysOf(route.days)} to decide, longer than the line's canary window.`,
        route.onPass === 'merge'
          ? "As the line's canary setting `on_pass` is `merge`, Spotlight merges it once it opens, unless the live config moved on or GitHub refuses, for example while required checks run: then it says so here and tries again every few hours."
          : "Spotlight does not merge it by itself, as the line's canary setting `on_pass` is `suggest`.",
        "After the merge, Spotlight compares how often the station's runs are corrected before and after it, and proposes a revert if that gets worse.",
      ].join(' ');
    case 'person':
      return `Spotlight proposes it for a person to judge. ${pattern} No canary runs: ${noCanaryAs(
        route,
      )} Judge the change yourself before you merge it, from the gates and checks below.`;
  }
};

const PICKED_BECAUSE: Readonly<Record<SearchObjective, string>> = {
  success:
    'Spotlight picked it because it did better than the live config on the held-out tasks.',
  cost: 'Spotlight picked it because it costs less per run than the live config and succeeds as often on the held-out tasks, within noise.',
  pattern: `Spotlight picked it because its replays showed the pattern it was asked to fix on significantly fewer of the pattern’s held-out tasks than the live config, and the bound on its loss in success on the control tasks stayed below the line’s margin. ${CONFIRMED_AFTER_MERGE}`,
};

const MARKED: Readonly<Record<ClaimMarks, string>> = {
  1: 'marking every replayed run on whether it makes that mistake, found it on significantly fewer of the pattern’s new tasks than with the live config.',
  2: 'marking every replayed run twice on whether it makes that mistake, found it on significantly fewer of the pattern’s new tasks than with the live config, counting only the runs where both marks agreed.',
};

const pickedBecause = (facts: ConfigPullRequestFacts): string =>
  facts.objective === 'pattern' && nonEmpty(facts.judgedClaim)
    ? `Spotlight picked it because the same mistake kept being corrected at this station, and a judge, ${MARKED[facts.claimMarks ?? ONE_CLAIM_MARK]} The bound on its loss in success on the control tasks stayed below the line’s margin. After the merge, Spotlight compares how often this mistake is corrected at the station before and after it. ${NARROW_WAIT} The claim the judge marked: “${defused(facts.judgedClaim)}”`
    : PICKED_BECAUSE[facts.objective];

const BODY_LIMIT = 65_536;

const MAX_BODY = 60_000;

const MAX_ROWS = 20;

const MAX_CHANGES = 30;

const MAX_INLINE = 80;

const MAX_VALUE = 1_000;

const MAX_FOLDED = 8;

const MAX_DIFF_LINES = 60;

const MAX_DIFF = 4_000;

const MAX_DIFF_LINE = 1_000;

const MAX_TITLE = 120;

const MAX_FOUND = 1_000;

const NOT_SCORED = '—';

const percent = (value: number): number => Math.round(value * 100);

const share = (score: number | null): string =>
  score === null ? NOT_SCORED : `${percent(score)}%`;

const shareWithin = (
  score: number | null,
  interval: ShownInterval | null,
): string =>
  score === null || interval === null
    ? share(score)
    : `${percent(score)}% (${percent(interval.low)}–${percent(interval.high)}%)`;

const points = (value: number): string =>
  `${value >= 0 ? '+' : '−'}${Math.abs(percent(value))}`;

const describeGain = (where: string, gain: ShownGain | null): string | null => {
  if (!gain) {
    return null;
  }

  const range = `${points(gain.gain)} points (${points(gain.low)} to ${points(gain.high)})`;

  switch (gain.significance) {
    case 'better':
      return `On the ${where} tasks it gained ${range} on the live config, more than the ${percent(gain.minGain)}-point gain the line counts as real.`;
    case 'worse':
      return `On the ${where} tasks it lost ${range} against the live config.`;
    case 'within-noise':
      return `On the ${where} tasks the difference, ${range}, is within noise: it is not clearly more than the ${percent(gain.minGain)}-point gain the line counts as real.`;
  }
};

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

const describePairs = (
  where: string,
  pairs: ShownPairs | null,
): string | null =>
  pairs && pairs.wins + pairs.losses + pairs.ties > 0
    ? `Set side by side with the live config's change on the ${where} tasks, without the judge knowing which was which, its change was better on ${plural(pairs.wins, 'task')}, worse on ${plural(pairs.losses, 'task')} and as good on ${plural(pairs.ties, 'task')}.`
    : null;

const describeOverfit = (facts: ConfigPullRequestFacts): string | null => {
  const { searched, heldOut } = facts.gains;

  if (facts.heldOutPending) {
    return 'Its held-out replay had not finished when this pull request opened, so Spotlight could not yet check whether its gain also shows on the held-out tasks the search never showed its agent.';
  }
  if (!searched || !heldOut) {
    return null;
  }

  switch (facts.overfit) {
    case 'likely':
      return `Its gain showed only on the tasks the search could see: ${points(searched.gain)} points on the searched tasks, but ${points(heldOut.gain)} points on the held-out tasks the search never showed its agent. It may fit the searched tasks rather than work better in general, so weigh that before merging.`;
    case 'too-few-held-out':
      return `It gained ${points(searched.gain)} points on the searched tasks, but only ${plural(heldOut.tasks, 'held-out task')} scored on both sides, too few to tell whether the gain also shows on tasks the search never showed its agent.`;
    case null:
      return null;
  }
};

const describeRegressionLimit = (
  facts: ConfigPullRequestFacts,
): string | null => {
  const { total } = facts.regressions;

  if (!facts.exceedsRegressionLimit || facts.maxRegressions === null) {
    return null;
  }

  const limit = facts.limitSizedToNoise
    ? `the limit of ${facts.maxRegressions} the station's replay noise allows`
    : `the line's regression limit of ${facts.maxRegressions} (\`max_regressions\`)`;

  return `Against the live config it regressed on ${plural(total ?? 0, 'task')}, over ${limit}, so weigh that before merging.`;
};

const describeRegressions = (facts: ConfigPullRequestFacts): string => {
  const { searched, heldOut } = facts.regressions;
  const onSearched =
    searched === null
      ? null
      : `on ${searched} of ${plural(facts.searchedTasks, 'searched task')}`;
  const onHeldOut =
    heldOut === null
      ? null
      : `on ${heldOut} of ${plural(facts.heldOutTasks, 'held-out task')}`;
  const regressed = [onSearched, onHeldOut].filter(
    (each): each is string => each !== null,
  );

  return [
    ...(regressed.length > 0
      ? [`Against the live config it regressed ${regressed.join(' and ')}.`]
      : []),
    ...(searched === null
      ? [
          'Spotlight could not compare it with the live config on the searched tasks.',
        ]
      : []),
    ...(heldOut === null
      ? [
          facts.heldOutPending
            ? 'Its held-out replay had not finished.'
            : 'It was not replayed on the held-out tasks.',
        ]
      : []),
    'The search never showed its agent the held-out tasks.',
  ].join(' ');
};

const cost = (amount: number | null, currency: string): string =>
  amount === null ? NOT_SCORED : `${amount.toFixed(2)} ${currency}`;

const fenceFor = (text: string): string => {
  const longest = Math.max(
    0,
    ...[...text.matchAll(/`+/g)].map((each) => each[0].length),
  );

  return '`'.repeat(Math.max(3, longest + 1));
};

const fenced = (text: string): string => {
  const fence = fenceFor(text);

  return `${fence}text\n${text.trim()}\n${fence}`;
};

const defused = (text: string): string => text.replace(/@/g, '@\u200b');

const capped = (text: string, max: number): string =>
  text.length > max
    ? `${startOf(text, max)}\n… Spotlight cut this value at ${max} characters.`
    : text;

const isInline = (value: string | null): boolean =>
  value === null || (value.length <= MAX_INLINE && !value.includes('\n'));

const inline = (value: string | null): string =>
  value === null ? 'not set' : `\`${defused(value).replace(/`/g, "'")}\``;

const changeName = (change: ShownChange): string =>
  nonEmpty(change.name)
    ? `\`${change.part}\` · ${markdownText(clippedText(change.name, MAX_TITLE))}`
    : `\`${change.part}\``;

const isLong = (change: ShownChange): boolean =>
  !isInline(change.was) || !isInline(change.now);

// A part added or removed whole, as a skill or a tool, has no value to show.
const shownChange = (change: ShownChange): string => {
  switch (change.kind) {
    case 'added':
      return change.now === null ? 'added' : `added, now ${inline(change.now)}`;
    case 'removed':
      return change.was === null
        ? 'removed'
        : `removed, was ${inline(change.was)}`;
    case 'changed':
      return change.was === null && change.now === null
        ? 'changed'
        : `${inline(change.was)} → ${inline(change.now)}`;
  }
};

const listedChange = (change: ShownChange): string =>
  isLong(change)
    ? `- ${changeName(change)}: ${change.kind}. The value is too long to show here.`
    : `- ${changeName(change)}: ${shownChange(change)}`;

const MARKS: Readonly<Record<DiffLine['kind'], string>> = {
  same: ' ',
  removed: '-',
  added: '+',
};

// The changed lines of a multi-line value, with three lines around each, so a
// one-line edit deep in a long prompt shows in the description.
const diffedChange = (change: ShownChange): string | null => {
  if (
    change.kind !== 'changed' ||
    change.was === null ||
    change.now === null ||
    (!change.was.includes('\n') && !change.now.includes('\n'))
  ) {
    return null;
  }

  const hunks = diffHunks(lineDiff(change.was, change.now));

  if (hunks.length === 0) {
    return null;
  }

  const total = hunks.reduce((sum, hunk) => sum + 1 + hunk.lines.length, 0);
  const bodyOf = (hunk: DiffHunk): string[] =>
    hunk.lines.map(
      (each) =>
        `${MARKS[each.kind]}${clippedText(defused(each.text), MAX_DIFF_LINE)}`,
    );
  const headerOf = (hunk: DiffHunk): string =>
    `@@ -${hunk.wasStart},${hunk.wasCount} +${hunk.nowStart},${hunk.nowCount} @@`;
  const shown: string[] = [];
  let size = 0;

  // Cut at a hunk's end where it can, else inside the last hunk with its
  // header recounted, so every header matches the lines under it.
  for (const hunk of hunks) {
    const body = bodyOf(hunk);
    let keep = 0;
    let used = headerOf(hunk).length + 1;

    while (
      keep < body.length &&
      shown.length + 1 + keep < MAX_DIFF_LINES &&
      size + used + body[keep].length + 1 <= MAX_DIFF
    ) {
      used += body[keep].length + 1;
      keep += 1;
    }

    if (keep === 0) {
      break;
    }

    shown.push(headerOf(cutHunk(hunk, keep)), ...body.slice(0, keep));
    size += used;

    if (keep < body.length) {
      break;
    }
  }

  const text = shown.join('\n');
  const fence = fenceFor(text);

  return [
    `**${changeName(change)}**: changed`,
    '',
    `${fence}diff\n${text}\n${fence}`,
    ...(shown.length < total
      ? ['', `Spotlight cut this diff at ${shown.length} of ${total} lines.`]
      : []),
  ].join('\n');
};

const foldedChange = (change: ShownChange): string => {
  const diffed = diffedChange(change);

  if (diffed !== null) {
    return diffed;
  }

  const shown = (label: string, value: string | null): string =>
    value === null
      ? `${label}: not set`
      : `${label}:\n\n${fenced(capped(defused(value), MAX_VALUE))}`;

  return [
    `**${changeName(change)}**: ${change.kind}`,
    '',
    '<details><summary>Was and now</summary>',
    '',
    shown('Was', change.was),
    '',
    shown('Now', change.now),
    '',
    '</details>',
  ].join('\n');
};

const describeChanges = (changes: readonly ShownChange[]): string => {
  const shown = changes.slice(0, MAX_CHANGES);
  const folded = shown.filter(isLong).slice(0, MAX_FOLDED);
  const listed = shown.filter((each) => !folded.includes(each));
  const more = changes.length - shown.length;

  return [
    '## What changes',
    ...(listed.length > 0 || more > 0
      ? [
          [
            ...listed.map(listedChange),
            ...(more > 0
              ? [`- ${plural(more, 'more change')} are not shown.`]
              : []),
          ].join('\n'),
        ]
      : []),
    ...folded.map(foldedChange),
  ].join('\n\n');
};

const RESULTS: Readonly<Record<TaskSide['result'], string>> = {
  succeeded: 'Succeeded',
  failed: 'Failed',
  mixed: 'Succeeded',
  unscored: 'Not scored',
  pending: 'Running',
  absent: 'Not replayed',
};

const cell = (text: string, max = MAX_FOUND): string =>
  markdownText(clippedText(text.replace(/\s+/g, ' ').trim(), max));

const driftValue = (value: DriftValue): string => {
  if (value === null) {
    return 'not set';
  }

  const shown = typeof value === 'string' ? value : JSON.stringify(value);

  return isInline(shown)
    ? `\`${defused(shown).replace(/`/g, "'")}\``
    : plural(shown.length, 'character');
};

const describeDrift = (drifted: readonly ShownDrift[]): string | null =>
  drifted.length > 0
    ? [
        '## The file differs from the live config',
        '',
        "The station's live config, which the search started from and tested against, is not what this file has. The change leaves these fields alone, so Spotlight wrote it onto the file as it is. Merging keeps the file's values for them, which the search did not test. Apply the line from this repository, or check that these values are the ones you want.",
        '',
        '| Field | Live config | This file |',
        '| --- | --- | --- |',
        ...drifted.map((each) =>
          each.values
            ? `| \`${each.field}\` | ${driftValue(each.values.applied)} | ${driftValue(each.values.inFile)} |`
            : `| \`${each.field}\` | differs | differs |`,
        ),
      ].join('\n')
    : null;

const sideCell = (side: TaskSide): string => {
  const result =
    side.result === 'mixed' && side.successRate !== null
      ? `${RESULTS.mixed} ${percent(side.successRate)}%`
      : RESULTS[side.result];

  return cell(`${result}: ${side.reason}`);
};

const UNTITLED = 'Untitled task';

const taskTable = (title: string, rows: readonly TaskRow[]): string[] => {
  if (rows.length === 0) {
    return [];
  }

  const shown = rows.slice(0, MAX_ROWS);
  const more = rows.length - shown.length;

  return [
    `### ${title}`,
    '',
    '| Task | Live config | Candidate | Regressed |',
    '| --- | --- | --- | --- |',
    ...shown.map(
      (row) =>
        `| ${cell(row.title ?? UNTITLED, MAX_TITLE)} | ${sideCell(row.live)} | ${sideCell(row.candidate)} | ${row.regressed ? 'Yes' : 'No'} |`,
    ),
    ...(more > 0 ? ['', `+${plural(more, 'more task')}.`] : []),
    '',
  ];
};

const describeTasks = (facts: ConfigPullRequestFacts): string | null => {
  const tables = [
    ...taskTable('Held-out tasks', facts.tasks.heldOut),
    ...taskTable('Searched tasks', facts.tasks.searched),
  ];

  return tables.length > 0
    ? ['## Task by task', '', ...tables].join('\n').trimEnd()
    : null;
};

const TRIGGERS: Readonly<Record<SearchFacts['trigger'], string>> = {
  schedule: 'the schedule of the search policy',
  alert: 'a station alert',
  request: 'a person, from a chat that improves the station',
  pattern:
    'Spotlight, for a pattern it found at the station, with nobody asking',
  'pattern-request': 'a person, for a pattern Spotlight found at the station',
};

const describeSearch = (
  search: SearchFacts,
  facts: ConfigPullRequestFacts,
): string => {
  const agent = search.agent
    ? [search.agent.harness, search.agent.model, search.agent.effort]
        .filter((each) => each !== null)
        .join(' · ')
    : 'none, Spotlight replayed only the candidate a person asked for';
  const refreshed = search.refreshedAt
    ? `refreshed ${search.refreshedAt.toISOString().slice(0, 10)}`
    : 'not refreshed yet';
  // The A/A discordance gate (b) was sized at when Spotlight had not measured it, whatever was measured since.
  const assumedAt = facts.proof?.control.assumed
    ? percent(facts.proof.control.discordance)
    : null;
  const calibrated =
    search.discordance === null
      ? null
      : `Two replays of the live config on the same task disagreed on ${percent(search.discordance)}% of the tasks of its calibration (A/A discordance).`;
  const sizedAt =
    assumedAt === null
      ? []
      : [
          calibrated === null
            ? `Gate (b) assumed an A/A discordance of ${assumedAt}%.`
            : `Gate (b) was sized before that, at an assumed ${assumedAt}%.`,
        ];
  const measured = [
    ...(search.spread === null
      ? []
      : [
          `Success on the replay set moves by up to ${percent(search.spread)} points between repeats of the same runs.`,
        ]),
    ...(calibrated === null ? [] : [calibrated]),
  ];
  const noise =
    measured.length === 0
      ? assumedAt === null
        ? 'Spotlight has not measured the noise of the replay set yet.'
        : `Spotlight has not measured the noise of the replay set yet, so gate (b) assumed an A/A discordance of ${assumedAt}%.`
      : [...measured, ...sizedAt].join(' ');
  const ownSpend = search.spentBeyondCeiling;
  const spent =
    ownSpend > 0
      ? `${cost(search.spent, facts.currency)}: ${cost(search.spent - ownSpend, facts.currency)} of the ${cost(search.ceiling, facts.currency)} ceiling, and ${cost(ownSpend, facts.currency)} on replays of new tasks after the search ended, which run on money of their own beyond the ceiling`
      : `${cost(search.spent, facts.currency)} of the ${cost(search.ceiling, facts.currency)} ceiling`;

  return [
    '## About this search',
    '',
    `- Started by: ${TRIGGERS[search.trigger]}`,
    `- Iterations: ${search.iterations} of ${search.maxIterations}, with up to ${plural(search.perIteration, 'candidate')} in each`,
    ...(search.reflections > 0
      ? [
          `- Reflections: ${search.reflections} of the iterations looked into why tasks failed`,
        ]
      : []),
    `- Spent: ${spent}`,
    `- Search agent: ${agent}`,
    `- Tasks: ${facts.searchedTasks} searched, ${facts.heldOutTasks} held out`,
    `- Replay set: ${plural(search.setRuns, 'run')}, ${refreshed}`,
    `- Noise: ${noise} The line counts a gain of at least ${percent(search.minGain)} points as real (\`min_gain\`).`,
  ].join('\n');
};

const NOTHING_HIDDEN =
  'The change raises no limit without a cause, swallows no error, reports nothing less, skips no check and removes no tool the pattern names.';

const UNCOMPARED =
  'Spotlight could not compare tool errors and journal steps with the live config.';

const observedOf = (check: ObservabilityCheck | null): readonly string[] => {
  if (check === null) {
    return [UNCOMPARED];
  }

  return check.flagged ? [] : [observabilityLine(check)];
};

const describeChecks = (checks: CheckedCandidate): string => {
  const flags = flagsOf(checks);

  return [
    '## Checks against hiding the failure',
    '',
    ...[
      ...(flags.length > 0 ? flags : [NOTHING_HIDDEN]),
      ...observedOf(checks.observability),
    ].map((each) => `- ${cell(each)}`),
    ...(leftToAPerson(checks.hiding, checks.observability)
      ? [
          '',
          'Check that the change removes the cause of the failure, not only its signs, before you merge it.',
        ]
      : []),
  ].join('\n');
};

const describeProof = (proof: CandidateProof | null): string | null =>
  proof
    ? [
        '## Gates',
        '',
        ...proofLinesOf(proof).map((each) => `- ${cell(each)}`),
      ].join('\n')
    : null;

const describeFound = (found: readonly string[]): string | null =>
  found.length > 0
    ? [
        '## What else Spotlight found',
        '',
        ...found.map((each) => `- ${cell(each)}`),
      ].join('\n')
    : null;

const SEPARATOR = '\n\n';

const fitBody = (sections: readonly string[]): string => {
  const kept = [...sections];
  const lengthOf = (parts: readonly string[], note: string) =>
    parts.join(SEPARATOR).length + note.length + SEPARATOR.length;
  const noteFor = (left: number) =>
    left === 0
      ? ''
      : `Spotlight left out the last ${plural(left, 'section')} to keep this description under the limit of GitHub, ${BODY_LIMIT} characters.`;

  while (
    kept.length > 1 &&
    lengthOf(kept, noteFor(sections.length - kept.length)) > MAX_BODY
  ) {
    kept.pop();
  }

  const note = noteFor(sections.length - kept.length);

  return [...kept, ...(note ? [note] : [])].join(SEPARATOR);
};

export const ConfigPullRequestBody = {
  titleOf(
    facts: Pick<ConfigPullRequestFacts, 'stationKey' | 'candidateName'>,
  ): string {
    return `${facts.stationKey}: ${facts.candidateName}`;
  },

  of(facts: ConfigPullRequestFacts): string {
    const { candidate, seed, currency } = facts;

    return fitBody([
      `Spotlight searched for a better config of the \`${facts.stationKey}\` station on the \`${facts.lineKey}\` line and found \`${defused(facts.candidateName)}\`. ${forCanaryOf(facts) ?? pickedBecause(facts)} This changes the station as the candidate has it: ${[...new Set(facts.changes.map((each) => each.part))].map((each) => `\`${each}\``).join(', ')}.`,
      ...(nonEmpty(facts.search.caveat) ? [facts.search.caveat] : []),
      ...[
        describeDrift(facts.drifted),
        describeOverfit(facts),
        describeRegressionLimit(facts),
      ].flatMap((each) => (nonEmpty(each) ? [each] : [])),
      describeChanges(facts.changes),
      ...[ladderSectionOf(facts.ladder ?? [])].flatMap((each) =>
        nonEmpty(each) ? [each] : [],
      ),
      ...(nonEmpty(facts.hypothesis)
        ? [
            `## Why it should be better\n\nThe agent that proposed it wrote:\n\n${fenced(capped(facts.hypothesis, MAX_VALUE))}`,
          ]
        : []),
      [
        '## How it scored',
        '',
        `| | \`${defused(facts.candidateName)}\` | Live config |`,
        '| --- | --- | --- |',
        `| Succeeded on the ${plural(facts.searchedTasks, 'searched task')} | ${shareWithin(candidate.searchScore, candidate.searchInterval)} | ${shareWithin(seed.searchScore, seed.searchInterval)} |`,
        `| Succeeded on the ${plural(facts.heldOutTasks, 'held-out task')} | ${shareWithin(candidate.heldOutScore, candidate.heldOutInterval)} | ${shareWithin(seed.heldOutScore, seed.heldOutInterval)} |`,
        `| Cost per run | ${cost(candidate.costPerRun, currency)} | ${cost(seed.costPerRun, currency)} |`,
        '',
        describeRegressions(facts),
        ...[
          describeGain('searched', facts.gains.searched),
          describeGain('held-out', facts.gains.heldOut),
          describePairs('searched', facts.pairs.searched),
          describePairs('held-out', facts.pairs.heldOut),
        ].flatMap((each) => (nonEmpty(each) ? ['', each] : [])),
      ].join('\n'),
      ...[describeProof(facts.proof)].flatMap((each) =>
        nonEmpty(each) ? [each] : [],
      ),
      describeChecks(facts.checks),
      ...(facts.unchecked.length > 0
        ? [
            `## Not checked\n\nThe file computes ${facts.unchecked.map((each) => `\`${each}\``).join(', ')} in Terraform, so Spotlight could not check them against the config the search started from. Check them by hand.`,
          ]
        : []),
      ...[
        describeTasks(facts),
        describeSearch(facts.search, facts),
        describeFound(facts.found),
      ].flatMap((each) => (nonEmpty(each) ? [each] : [])),
    ]);
  },
};
