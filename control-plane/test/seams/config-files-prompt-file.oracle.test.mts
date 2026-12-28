// A station's prompt often is in a file of its own. Spotlight writes the new prompt there, and never into a file that
// something else reads.
//
//   prompt = file("${path.module}/prompts/shared.md")   # another station reads it too
//   →        file("${path.module}/prompts/core/delivery/build.md"), a new file
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  asked,
  type Fields,
  outcomeIn,
  withoutCarriage,
} from './config-file-edits';
import { noting, saying, seen } from './histories';
import { type Files, terraformAfter } from './terraform-answers';

const D = '$';
const OWN = 'prompts/core/delivery/build.md';
const OWN_DESCRIPTION = 'prompts/core/delivery/build.description.md';

// Where the prompt is now.
const PLACES = [
  OWN,
  'prompts/core/delivery/build-2.md',
  'prompts/shared.md',
] as const;

// What else reads the file of the prompt, or of the description.
const READERS = [
  'nothing',
  'a station of the same file',
  'a station of the same file, without the spaces around it',
  'a station of another file',
  'another module',
  'a station of the same file that has the same description',
] as const;

interface History {
  // The folder of the Terraform files.
  readonly folder: string;
  readonly place: (typeof PLACES)[number];
  readonly reader: (typeof READERS)[number];
  // Files that already have the names a new one would get, and that nothing reads.
  readonly taken: readonly string[];
  // The file of the station's description, if it has one.
  readonly description: string | null;
  readonly changes: readonly ('prompt' | 'description')[];
  // Which files end their lines with a carriage return.
  readonly crlf: 'none' | 'texts' | 'all';
  readonly wanted: string;
}

const WANTED: readonly string[] = [
  'Ship.\n',
  '',
  // oxlint-disable-next-line no-template-curly-in-string -- in a file of its own no text means anything to Terraform
  '  Use $$${x} and %%{y}.\n\n\t"é" 😀 \\n\nEOT',
  'One.\nTwo.\n',
  ' ',
];

const inFolder = (folder: string, path: string): string =>
  path.startsWith('../')
    ? inFolder(folder.replace(/[^/]+\/$/, ''), path.slice(3))
    : `${folder}${path}`;

const file = (path: string): string => `file("${D}{path.module}/${path}")`;

const line = (key: string, station: readonly string[]): string =>
  `resource "spotlight_line" "core_${key}" {
  team_id = spotlight_team.core.id
  key     = "${key}"

  station {
    key  = "build" # the first
    kind = "work"
${station.map((each) => `    ${each}\n`).join('')}  }
}
`;

// The file that something else reads.
const readFile = ({ place, description, reader }: History): string =>
  reader === 'a station of the same file that has the same description'
    ? (description ?? place)
    : place;

const readBy = ({ folder, place, reader }: History): Files => {
  const other = (path: string) => line('other', [`prompt = ${file(path)}`]);

  switch (reader) {
    case 'nothing':
    case 'a station of the same file':
    case 'a station of the same file, without the spaces around it':
    case 'a station of the same file that has the same description':
      return {};
    case 'a station of another file':
      return { [`${folder}other.tf`]: other(place) };
    case 'another module':
      return { [`${folder}more/main.tf`]: other(`../${place}`) };
  }
};

const mainText = (
  history: History,
  prompt: string,
  described: string | null,
): string => {
  const { reader } = history;
  const read = file(readFile(history));
  const own = line('delivery', [
    `prompt = ${file(prompt)} # the prompt`,
    ...(described === null ? [] : [`description = ${file(described)}`]),
  ]);

  return reader === 'a station of the same file'
    ? `${line('other', [`prompt = ${read}`])}\n${own}`
    : reader === 'a station of the same file, without the spaces around it'
      ? `${own}\n${line('other', [`prompt = trimspace(${read})`])}`
      : reader === 'a station of the same file that has the same description'
        ? `${own}\n${line('other', [`description = ${read}`])}`
        : own;
};

const PROMPT = 'Build it.\nTest it.\n';
const DESCRIPTION = 'It builds.\n';

const carriage = (text: string): string => text.replace(/\n/g, '\r\n');

const textIn = ({ crlf }: History, text: string): string =>
  crlf === 'none' ? text : carriage(text);
const codeIn = ({ crlf }: History, text: string): string =>
  crlf === 'all' ? carriage(text) : text;

const filesOf = (history: History): Files => {
  const { folder, place, description, taken } = history;

  return {
    ...Object.fromEntries(
      taken.map((each) => [inFolder(folder, each), 'Somebody else’s.\n']),
    ),
    ...(description === null
      ? {}
      : { [inFolder(folder, description)]: textIn(history, DESCRIPTION) }),
    [inFolder(folder, place)]: textIn(history, PROMPT),
    ...readBy(history),
    [`${folder}main.tf`]: codeIn(
      history,
      mainText(history, place, description),
    ),
  };
};

const appliedIn = ({ place, description }: History): Fields => ({
  key: 'build',
  kind: 'work',
  decisions: true,
  memories: true,
  prompt: PROMPT,
  description:
    description === null ? null : description === place ? PROMPT : DESCRIPTION,
});

const candidateOf = (history: History): Fields => ({
  ...appliedIn(history),
  ...Object.fromEntries(
    history.changes.map((each) => [
      each,
      each === 'prompt' ? history.wanted : `${history.wanted}About it.\n`,
    ]),
  ),
});

const numbered = (path: string, number: number): string =>
  number === 1 ? path : path.replace(/\.md$/, `-${number}.md`);

const isRead = (history: History, path: string): boolean =>
  history.reader !== 'nothing' && path === readFile(history);

// The file each new text belongs in: the station's own if nothing else reads it, else the first name that is free.
const owedOf = (history: History): Files => {
  const { folder, place, description, changes } = history;
  const before = filesOf(history);
  const targetOf = (own: string, now: string, other: string | null): string =>
    now === own && !isRead(history, now) && now !== other
      ? own
      : ([1, 2, 3, 4]
          .map((each) => numbered(own, each))
          .find((each) => !(inFolder(folder, each) in before)) ?? '');
  const prompt = changes.includes('prompt')
    ? targetOf(OWN, place, description)
    : place;
  const described =
    description !== null && changes.includes('description')
      ? targetOf(OWN_DESCRIPTION, description, place)
      : description;
  const candidate = candidateOf(history);
  const main = codeIn(history, mainText(history, prompt, described));
  const texts = changes.map((each): [string, string] => [
    inFolder(folder, (each === 'prompt' ? prompt : described) ?? ''),
    textIn(history, String(candidate[each])),
  ]);

  return {
    ...(main === before[`${folder}main.tf`]
      ? {}
      : { [`${folder}main.tf`]: main }),
    ...Object.fromEntries(texts),
  };
};

const histories: readonly History[] = ['', 'spotlight/', 'infra/spotlight/']
  .flatMap((folder) =>
    PLACES.flatMap((place) =>
      READERS.flatMap((reader) =>
        [
          [],
          [OWN],
          [OWN, 'prompts/core/delivery/build-2.md', OWN_DESCRIPTION],
        ].flatMap((taken) =>
          [null, place, OWN_DESCRIPTION, 'about.md'].flatMap((description) =>
            (description === null
              ? [['prompt'] as const]
              : ([
                  ['prompt'],
                  ['description'],
                  ['prompt', 'description'],
                ] as const)
            ).map((changes) => ({
              folder,
              place,
              reader,
              taken: taken.filter(
                (each) => each !== place && each !== description,
              ),
              description,
              changes,
            })),
          ),
        ),
      ),
    ),
  )
  .filter(
    ({ place, reader, description, changes }) =>
      (description !== null ||
        reader !==
          'a station of the same file that has the same description') &&
      // The known fault: only direct readers in the same file are looked for.
      !(
        place === OWN &&
        description !== place &&
        changes.some((each) => each === 'prompt') &&
        [
          'a station of the same file, without the spaces around it',
          'a station of another file',
          'another module',
        ].includes(reader)
      ),
  )
  .map((each, at) => ({
    ...each,
    crlf: (['none', 'texts', 'all'] as const)[at % 3] ?? 'none',
    wanted: WANTED[at % 5] ?? '',
  }));

oracleProperty({
  id: 'config-files-prompt-file',
  law: {
    statement:
      'A new prompt or description goes into the file the station reads it from, if that is the station’s own and nothing else in the same Terraform file reads it. Otherwise it goes into a new file under the station’s own name, with a number behind it while the name is taken, and the station reads that one. No other file changes, so whatever else reads a prompt says what it said. Undone, every attribute says what it said before.',
    authority:
      "hcl-edit.spec.ts: 'writes a changed prompt to the station’s own file, leaving a file another station reads alone' and 'edits the station’s own prompt file in place, and picks a free name when the usual one is taken'. What Terraform says is in hcl/answers.jsonl, from the reader inside Terraform 1.17.0: hcl/answers.go.txt says how.",
    limits:
      'One station with a prompt and at most one description, one other reader of either, three folders, up to two taken names, and five texts and three kinds of line ends that take turns instead of meeting every other choice. A new file that is undone stays behind. Left out is the known fault: when the station’s own file, of its prompt or of its description, is also read by another file of the module, by another module, or inside a function such as trimspace, it is written all the same, and the other reader changes with it.',
  },
  owns: [
    'src/platform/hcl/hcl-edit.ts#editedHclBlock',
    'src/contexts/configuration/infrastructure/terraform/hcl-station-source-edits.ts#HclStationSourceEdits',
    'src/contexts/replays/infrastructure/acl/configuration-station-source.editor.ts#ConfigurationStationSourceEditor',
  ],
  histories,
  label: (history) => JSON.stringify(history),
  model: owedOf,
  driver: noting(async (history: History, observe) => {
    const path = `${history.folder}main.tf`;
    const before = filesOf(history);
    const from = appliedIn(history);
    const to = candidateOf(history);
    const edit = await asked(path, before, { from, to });

    observe('edit', edit);

    if ('files' in edit) {
      const after = { ...before, ...edit.files };

      observe('settled', await asked(path, after, { from: to, to }));
      observe('undone', await asked(path, after, { from: to, to: from }));
    }
  }),
  check: (history, observations, owed): Verdict => {
    const before = filesOf(history);
    const filesIn = (name: string): Files | null => {
      const outcome = outcomeIn(observations, name);

      return outcome && 'files' in outcome ? outcome.files : null;
    };
    const edit = filesIn('edit');
    const said = (after: Files) => {
      const { values, ...others } = terraformAfter({
        before,
        after,
        asked: history.changes.map(
          (each) =>
            `${history.folder}main.tf/resource.spotlight_line.core_delivery:delivery/station:build/${each}`,
        ),
      });

      return { values: withoutCarriage(values ?? []), ...others };
    };
    const says = (fields: Fields) => ({
      values: history.changes.map((each) => fields[each]),
    });
    const after = { ...before, ...owed };
    const saidAfter = said(after);
    const saidUndone = said({
      ...after,
      ...filesIn('undone'),
    });

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs('edit', 'only the files that are its own', edit, owed) ??
      differs(
        'edit',
        'Terraform says what was meant',
        saidAfter,
        says(candidateOf(history)),
      ) ??
      differs('settled', 'nothing is left to do', filesIn('settled'), {}) ??
      differs(
        'undone',
        'Terraform says what it said',
        saidUndone,
        says(appliedIn(history)),
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'nothing is written',
      law: 'only the files that are its own',
      history: { enumerated: 0 },
      corrupt: saying('edit', { files: {}, unchecked: [], drifted: [] }),
    },
    {
      name: 'it is written once more',
      law: 'nothing is left to do',
      history: { enumerated: 0 },
      corrupt: saying('settled', {
        files: { 'main.tf': '' },
        unchecked: [],
        drifted: [],
      }),
    },
  ],
});
