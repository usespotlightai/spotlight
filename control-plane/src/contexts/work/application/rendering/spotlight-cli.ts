const REMEMBER =
  '- `spotlight remember`: propose a memory for later runs, which a person approves first;';

// Without a task of its own, a run can only pass on what a person wrote on one.
const REMEMBER_AN_ANSWER =
  '- `spotlight remember --answer`: propose a memory from a person’s answer or correction on a task that you look after. Spotlight gives you the reference with it. A person approves the memory first;';

const sectionWith = (memories: readonly string[]): string =>
  [
    '## What the `spotlight` CLI can do',
    [
      '- `spotlight history`: write a station’s recent runs to files — configs, journals, outcomes and diffs;',
      '- `spotlight trace`: write a task’s trace to a JSON file, and print a summary;',
      '- `spotlight recall`: find the team’s memories by words, or print one in full by its key;',
      ...memories,
      '- `spotlight tools`: list, find, read and call the tools of this run;',
      '- `spotlight tools search`: find a tool by what it does;',
      '- `spotlight tools describe`: show a tool’s inputs and its approval;',
      '- `spotlight tools call`: call a tool, and print its answer as JSON;',
      '- `spotlight show`: show a server you started on the task, so that a person can open it.',
    ].join('\n'),
    'Before you tell the person you cannot know something about earlier runs, stations, tools or the team’s memories, check the CLI: run `spotlight --help`, then `--help` of the command that fits.',
  ].join('\n\n');

export const SpotlightCli = {
  section: sectionWith([REMEMBER]),
  inChat: sectionWith([]),
  inAgentsChat: sectionWith([REMEMBER_AN_ANSWER]),
};
