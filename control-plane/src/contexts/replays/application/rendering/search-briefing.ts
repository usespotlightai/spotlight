import type { SearchLesson } from '@replays/application/ports/search-lessons.port';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import { SEED_NAME } from '@replays/domain/value-objects/candidate-name.vo';
import type { FailureCause } from '@replays/domain/value-objects/failure-cause.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { hidingFixRules } from '@shared-kernel/domain/hiding-fixes';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  changeableFields,
  type SearchableField,
} from '@shared-kernel/domain/value-objects/searchable-field';

export const SEED_HYPOTHESIS =
  'The live config the search started from, replayed as it is.';

export interface SearchBriefingFacts {
  readonly stationKey: string;
  readonly stationName: string;
  readonly lineKey: string;
  readonly seed: StationBlock;
  readonly iteration: number;
  readonly iterations: number;
  readonly perIteration: number;
  readonly left: Money;
  readonly ceiling: Money;
  readonly searchedTasks: number;
  readonly heldOutTasks: number;
  readonly objective: SearchObjective;
  // The fields the search leaves as they are.
  readonly keep: readonly SearchableField[];
  // Why Spotlight could not write an earlier candidate into the station's file, or null.
  readonly unwritable: string | null;
  readonly configCauses: readonly FailureCause[];
  readonly asks: readonly string[];
  readonly pattern: PatternEvidence | null;
  readonly lessons: readonly SearchLesson[];
}

// The pattern a search compares on, fixed before the first proposer ran.
interface PatternEvidence {
  readonly shows: string;
  readonly reproduction: string | null;
  // The pattern's runs on tasks the proposers may see; runs of held-out tasks are left out.
  readonly runs: readonly string[];
  // No replay can show it: the search proposes one change for a canary on live tasks.
  readonly provesOnCanary: boolean;
  // The unused skills and tools, such as `skill deploy-runbook`, when replays here do not track live work, so only removing them is tried.
  readonly onlyRemoves?: readonly string[] | null;
  // The cheaper models a cost pattern's search tries, cheapest first (R11-P2-75).
  readonly ladder?: readonly string[];
}

const CANARY_AIM = `## What counts as better\n\nThis search was asked to fix one pattern of the station that no replay can show, so a canary on the station's live tasks proves the fix, not these replays. Propose the one change that removes the pattern's cause. Spotlight replays it only on the station's other tasks, to bound how much success it could cost there; a change that loses badly there is out.`;

// A quiet station's seed replayed the pattern's tasks, then found no replay here can prove a fix.
const SEEDED_CANARY_AIM = `## What counts as better\n\nThis search was asked to fix one pattern of the station that no replay here can prove a fix for, so a canary on the station's live tasks proves the fix, not these replays. Propose the one change that removes the pattern's cause. Spotlight bounds how much success it could cost on the station's other tasks; a change that loses badly there is out.`;

// Replays here do not track live work, so only removing what no run used is tried, on a canary (R11-P2-61).
const lowRiskAimOf = (parts: readonly string[]): string =>
  `## What counts as better\n\nThis station's replays do not track live work, so a canary on the station's live tasks proves the fix, and Spotlight takes only a low-risk change. Propose one candidate that removes only these unused parts and changes nothing else: ${parts.map((each) => `\`${each}\``).join(', ')}. Spotlight rejects any other change.`;

// A cost pattern's search steps down the cost ladder: one candidate per cheaper model, replayed cheapest first until one holds (R11-P2-75).
const ladderOf = (
  ladder: readonly string[] | undefined,
  keep: readonly SearchableField[],
): string[] =>
  ladder === undefined || ladder.length === 0
    ? []
    : [
        `## The models to try\n\nThis search tries cheaper models on the same work, one candidate each: ${ladder.map((each) => `\`${each}\``).join(', ')}. Propose them in that order, cheapest first. Each candidate changes only the block's \`model\`${keep.includes('effort') ? '' : ', and its `effort` where that model needs another'}. Spotlight replays them one at a time and stops at the first that cuts the pattern within the regression limit. It rejects any other change.`,
      ];

// Where a station may spend without needing to, of the fields the search may change.
const savingsOf = (keep: readonly SearchableField[]): string => {
  const may = (field: SearchableField, saving: string): string[] =>
    keep.includes(field) ? [] : [saving];
  const savings = [
    [...may('model', 'a cheaper model'), ...may('effort', 'a lower effort')],
    may('prompt', 'a shorter prompt'),
    [...may('tools', 'tools'), ...may('skills', 'skills')].map((each, at) =>
      at === 0 ? `fewer ${each}` : each,
    ),
  ].flatMap((each) => (each.length === 0 ? [] : [each.join(' or ')]));

  return savings.length === 0 ? '' : `: ${savings.join(', ')}`;
};

const aimOf = (
  objective: SearchObjective,
  keep: readonly SearchableField[],
): string =>
  objective === 'cost' ? `${COST_AIM}${savingsOf(keep)}.` : AIMS[objective];

const AIMS: Readonly<Record<Exclude<SearchObjective, 'cost'>, string>> = {
  success: `## What counts as better\n\nA candidate is better when it succeeds on more tasks. Where two succeed as often, the cheaper one per run is better.`,
  pattern: `## What counts as better\n\nThis search was asked to fix one pattern of the station, and compares candidates on it. Spotlight scores every replay run on whether it shows the pattern. A candidate is better when its replays show the pattern on fewer of the pattern's tasks than the live config's replays did: at least 2 tasks fewer, or at most half as many. Success on the station's tasks only guards: a candidate that succeeds clearly less often than the live config is out, however much less it shows the pattern.`,
};

const COST_AIM = `## What counts as better\n\nThe live config already succeeds on nearly every task, so this search looks for the same success at less cost. A candidate is better when it costs less per run and succeeds as often as the live config, within noise. One that succeeds clearly less often is out, however cheap. Look for what the station spends without needing to`;

const foundOf = (causes: readonly FailureCause[]): string[] =>
  causes.length === 0
    ? []
    : [
        [
          '## What looking into the stall found',
          '',
          'An earlier iteration looked into why the search stalled, and found these failures a change to the config could fix:',
          '',
          ...causes.map(
            (each) =>
              `- Task \`${each.taskId.value}\`: ${each.evidence}${nonEmpty(each.suggestion) ? ` Suggested: ${each.suggestion}` : ''}`,
          ),
        ].join('\n'),
      ];

const askedOf = (asks: readonly string[]): string[] =>
  asks.length === 0
    ? []
    : [
        [
          '## What you were asked to fix',
          '',
          `Someone asked this search to fix ${asks.length === 1 ? 'a problem' : 'these problems'} at the station. Propose candidates that address ${asks.length === 1 ? 'it' : 'them'}, each a real change to the block below, and say in each hypothesis which problem it addresses and how. Spotlight rejects a candidate that runs as the live config or the block below does, since replaying it would only measure that config again. If no change to the block can address a problem, propose nothing for it.`,
          ...asks.flatMap((each, at) => [
            '',
            `### Problem ${at + 1}`,
            '',
            each,
          ]),
        ].join('\n'),
      ];

const patternOf = (pattern: PatternEvidence | null): string[] =>
  pattern === null
    ? []
    : [
        [
          '## The pattern, and how a run shows it',
          '',
          `A run shows the pattern when: ${pattern.shows}.`,
          ...(pattern.reproduction === null ? [] : ['', pattern.reproduction]),
          ...(pattern.runs.length === 0
            ? []
            : [
                '',
                `Live runs that showed it: ${pattern.runs.map((each) => `\`${each}\``).join(', ')}. \`spotlight history\` writes the station's latest runs; where one of these is not among them, add \`--since\` with an earlier date.`,
              ]),
        ].join('\n'),
      ];
const lessonsOf = (lessons: readonly SearchLesson[]): string[] =>
  lessons.length === 0
    ? []
    : [
        [
          '## What earlier changes taught',
          '',
          'Spotlight keeps a lesson from what each earlier change to this station did, judged only on what proposers may see. Use them to avoid a change that did not work, and to build on one that did:',
          '',
          ...lessons.map(
            (each) =>
              `- ${each.cue}. ${each.lesson}: ${each.verdict}, ${each.confidence} confidence.${each.notes.length === 0 ? '' : ` ${each.notes.join(' ')}`}`,
          ),
        ].join('\n'),
      ];

const HIDING_FIXES = [
  '## Fix the cause, do not hide it',
  '',
  'A change that hides a failure is not a fix. Spotlight rejects a candidate whose prompt tells the agent to:',
  ...hidingFixRules('in the hypothesis'),
  '- report less, such as leaving failures out of its hand-over or forcing an exit code of 0.',
  'Spotlight also compares the tool errors and steps of each candidate’s replays with those of the block above. A candidate with far fewer of them that succeeds no more often, or one that removes a tool or skill named in the problem this search is for, is left to a person and never picked by itself.',
].join('\n');

const money = (spend: Money): string =>
  `${spend.amount.toFixed(2)} ${spend.currency}`;

const named = (fields: readonly string[]): string =>
  fields.map((each) => `\`${each}\``).join(', ');

const keptOf = (keep: readonly SearchableField[]): string[] =>
  keep.length === 0
    ? []
    : [
        '',
        `The team keeps these fields as they are: ${named(keep)}. Do not change them, also where a problem, a lesson or a suggestion above asks for it. Look for the improvement in the fields that may change.`,
      ];

const unwritableOf = (reason: string | null): string[] =>
  reason === null
    ? []
    : [
        '',
        `Spotlight could not write an earlier candidate of this search into the station's config file: “${reason}” Leave that part of the block as it is.`,
      ];

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

export const SearchBriefing = {
  of(facts: SearchBriefingFacts): string {
    const { stationKey: key, lineKey: line } = facts;
    const folder = `.spotlight/history/${key}`;
    const afterThis = facts.iterations - facts.iteration;

    return [
      '# Searching for a better station',
      `You are iteration ${facts.iteration} of ${facts.iterations} of a search for a better config of the ${facts.stationName} station (\`${key}\`) on the \`${line}\` line. Spotlight replays each candidate you propose on the station's own past tasks and scores it with the station's own checks and judge. Work from what those replays actually did, not from guesses.`,
      facts.pattern?.onlyRemoves
        ? lowRiskAimOf(facts.pattern.onlyRemoves)
        : facts.pattern?.provesOnCanary
          ? facts.pattern.reproduction !== null
            ? SEEDED_CANARY_AIM
            : CANARY_AIM
          : aimOf(facts.objective, facts.keep),
      ...patternOf(facts.pattern),
      ...ladderOf(facts.pattern?.ladder, facts.keep),
      ...askedOf(facts.asks),
      ...lessonsOf(facts.lessons),
      ...foundOf(facts.configCauses),
      `## Where the search started\n\nEvery candidate is a change to this station block, the station's live config when the search started:\n\n\`\`\`json\n${JSON.stringify(facts.seed.value, null, 2)}\n\`\`\``,
      [
        '## What you have to spend',
        '',
        `- Propose at most ${plural(facts.perIteration, 'candidate')} in this run, the one you expect most from first. Spotlight replays them in that order, each on as many searched tasks as the money left pays for, and refuses one it cannot pay to replay on the ${MIN_PAIRED_TASKS} tasks a comparison needs.`,
        `- ${money(facts.left)} of the search's ${money(facts.ceiling)} are left, for every replay and agent run still to come.`,
        `- ${afterThis === 0 ? 'No iterations come after this one' : `${plural(afterThis, 'more iteration')} may follow this one, each starting from what the candidates so far scored`}.`,
      ].join('\n'),
      `## What you see\n\nCandidates are replayed on ${plural(facts.searchedTasks, 'task')}. Spotlight holds out ${plural(facts.heldOutTasks, 'more task')} you never see: the best candidates are scored on them once the search ends, so a change that only fits the tasks you see will not win.`,
      [
        '## What may change',
        '',
        `A candidate may change only the station's ${named(changeableFields(facts.keep))}. Keep every other field exactly as the block above has it: its key, name, kind, check, judge, alerts, passesTo, ends, runners and the rest. Spotlight rejects a candidate that changes one of them.`,
        ...keptOf(facts.keep),
        ...unwritableOf(facts.unwritable),
      ].join('\n'),
      HIDING_FIXES,
      [
        '## How to go about it',
        '',
        `1. Write the station's runs and this search's results to files:\n\n   \`\`\`\n   spotlight history --station ${key} --line ${line}\n   \`\`\`\n\n   It prints where it wrote them: \`${folder}/index.md\` has one line per run and a table of the candidates so far; \`current.json\` is the block above; each run has \`runs/<run>/journal.md\`, \`outcome.json\` and, where it changed code, \`diff.patch\`; each candidate has \`candidates/<name>/block.json\`, \`changes.diff\`, \`hypothesis.md\`, \`score.json\` and the journal and \`result.json\` of each of its replay runs under \`runs/<original run>/\`. A replay's \`result.json\` holds its verdict, a code for each reason it failed and, where the judge failed it, an \`guidance\` line on what the run should do differently. The candidate named \`${SEED_NAME}\` is the block above, replayed as it is. Read and \`grep -r\` across those files with your own tools.`,
        '2. Find what made runs fail, then change the block to fix that. Change one thing per candidate, or say why two changes cannot be separated.',
        `3. Propose each candidate, from a file or from stdin:\n\n   \`\`\`\n   spotlight candidate --name <name> --hypothesis <text | @file> <station.json | ->\n   \`\`\`\n\n   The name is a slug: lowercase letters, digits and hyphens, starting with a letter or digit, at most 63 characters, unique in this search, and not \`${SEED_NAME}\`. The hypothesis says what you expect the change to improve, and why.`,
        '4. A rejected candidate comes back with the problems in it; fix them and propose it again. A rejected one does not count as one of your candidates, but you may only try so often.',
        '5. End the run once you have proposed your candidates. Spotlight replays them after you, and the next iteration sees how they did.',
      ].join('\n'),
    ].join('\n\n');
  },
};
