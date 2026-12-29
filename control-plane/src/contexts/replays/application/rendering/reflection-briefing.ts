import type { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import {
  changeableFields,
  type SearchableField,
} from '@shared-kernel/domain/value-objects/searchable-field';

export interface ReflectionBriefingFacts {
  readonly stationKey: string;
  readonly stationName: string;
  readonly lineKey: string;
  readonly iteration: number;
  readonly iterations: number;
  readonly incumbentName: string;
  readonly seed: boolean;
  readonly tasks: readonly ReflectedTask[];
  readonly keep: readonly SearchableField[];
}

const mayMake = (keep: readonly SearchableField[]): string =>
  keep.length === 0
    ? 'its prompt, model, effort, tools, skills and the like'
    : `only to its ${changeableFields(keep).join(', ')}; it keeps its ${keep.join(', ')}`;

const causesOf = (keep: readonly SearchableField[]): string =>
  [
    `- \`config\`: the station’s config is why it failed, and a change the search may make (${mayMake(keep)}) could make it succeed.`,
    '- `task`: the task itself is why: it is unclear, requires something impossible, or depends on something its replay does not have. Suggest taking it out of the replay set, or how to word it.',
    '- `judge`: the judge failed a run that did what the task required: its `result.json` says `judge-failed`, yet the journal and diff show the task done, or the `guidance` field requests something the task never required. Suggest what a person should look at in the judge.',
    '- `check`: its `result.json` says `check-failed`, yet the journal and diff show the task done, or repeats of the same task fail and pass with the same change. Suggest what a person should look at in the check.',
    '- `infra`: the run failed around the work, not in it: a timeout, the network, a missing tool or service.',
  ].join('\n');

export const ReflectionBriefing = {
  of(facts: ReflectionBriefingFacts): string {
    const { stationKey: key, lineKey: line } = facts;
    const folder = `.spotlight/history/${key}`;
    const best = facts.seed
      ? `the live config the search started from, \`${facts.incumbentName}\``
      : `the candidate \`${facts.incumbentName}\``;

    return [
      '# Looking into why a search stalled',
      `You are iteration ${facts.iteration} of ${facts.iterations} of a search for a better config of the ${facts.stationName} station (\`${key}\`) on the \`${line}\` line. Its last two iterations proposed nothing that beat the best config before them. Before it spends more, find out why the tasks below still fail, and whether a change to the station’s config could fix them at all.`,
      '## Propose nothing\n\nThis run proposes no candidates: Spotlight rejects `spotlight candidate` from it. It records one cause for each failing task.',
      [
        '## The failing tasks',
        '',
        `The best config so far is ${best}. It still fails these searched tasks:`,
        '',
        '| Task | Original run | Failing replay run |',
        '| --- | --- | --- |',
        ...facts.tasks.map(
          (each) =>
            `| \`${each.taskId.value}\` | \`${each.originalRunId.value}\` | \`${each.replayRunId.value}\` |`,
        ),
      ].join('\n'),
      `## Causes\n\nChoose for each task the one cause that explains its failure best:\n\n${causesOf(facts.keep)}`,
      [
        '## How to go about it',
        '',
        `1. Write the station’s runs and this search’s results to files:\n\n   \`\`\`\n   spotlight history --station ${key} --line ${line}\n   \`\`\`\n\n   It prints where it wrote them, under \`${folder}\`. Each failing replay is in \`candidates/${facts.incumbentName}/runs/<original run>/\` (one folder per repeat where each run was replayed more than once): its \`journal.md\`, \`result.json\` with the verdict, a code for each reason it failed and, where the judge failed it, an \`guidance\` line on what the run should do differently, and \`diff.patch\`. The original run is in \`runs/<original run>/\`. Compare what the replay did with what the original did and what the task required. Read and \`grep -r\` across those files with your own tools.`,
        '2. Record a cause for each task in the table:\n\n   ```\n   spotlight cause --task <task> --cause config|task|judge|check|infra --evidence <text | @file> [--suggestion <text | @file>]\n   ```\n\n   The evidence says what in the runs shows the cause: a step of the journal, a line of the diff, what the task required that the run did not do. The suggestion says what a person, or the next iteration, should change. Recording a task’s cause again replaces the one before.',
        '3. If any task’s cause is `config`, the search goes on with at least one more iteration, which reads your causes, as long as its budget still covers it. If none is, the search ends, and the person who started it reads what you suggest fixing outside the config.',
        '4. End the run once every task has a cause.',
      ].join('\n'),
    ].join('\n\n');
  },
};
