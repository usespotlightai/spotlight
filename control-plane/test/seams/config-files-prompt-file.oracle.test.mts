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

type Place = (typeof PLACES)[number];

interface Reader {
  // Whether it may read the file of the prompt; what cannot be told counts.
  readonly reads: boolean;
  // It reads the file of the description instead.
  readonly ofDescription?: true;
  // Behind the line, in its own file.
  readonly beside?: (place: string) => string;
  // Files of the repository, from the folder of the line's file.
  readonly files?: (place: string) => Files;
  readonly links?: readonly string[];
}

interface History {
  // The folder of the Terraform files.
  readonly folder: string;
  readonly place: Place;
  // The name of one of the readers.
  readonly reader: string;
  // Files that already have the names a new one would get, and that nothing reads.
  readonly taken: readonly string[];
  // Spotlight sees those only in the list of all paths.
  readonly unread: boolean;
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

const other = (prompt: string): string => line('other', [`prompt = ${prompt}`]);
const local = (value: string): string => `locals {\n  text = ${value}\n}\n`;

const READERS: Readonly<Record<string, Reader>> = {
  nothing: { reads: false },
  'another station': { reads: true, beside: (place) => other(file(place)) },
  'another station that reads the description': {
    reads: true,
    ofDescription: true,
    beside: (place) => line('other', [`description = ${file(place)}`]),
  },
  'a function around it, in another file': {
    reads: true,
    ofDescription: true,
    files: (place) => ({ 'other.tf': other(`trimspace(${file(place)})`) }),
  },
  'a claim of its own judge': {
    reads: true,
    beside: (place) => local(`{ judge = [{ claims = [${file(place)}] }] }`),
  },
  'a text around it': {
    reads: true,
    beside: (place) => other(`<<EOT\n${D}{${file(place)}}\nEOT`),
  },
  'a condition': {
    reads: true,
    beside: (place) => other(`var.on ? ${file(place)} : "b"`),
  },
  'a path that a function puts together': {
    reads: true,
    beside: (place) => local(`file(format("%s/${place}", path.module))`),
  },
  'a path in pieces': {
    reads: true,
    beside: (place) =>
      local(
        `file("${D}{path.module}/${place.replace(/([\w-]+)\.md$/, `${D}{"$1"}.md`)}")`,
      ),
  },
  'a path with an escape': {
    reads: true,
    beside: (place) =>
      local(`file("./${place.replace(/\.md$/, '\\u002emd')}")`),
  },
  'the same name in another folder': {
    reads: true,
    beside: (place) => other(file(`more/${place.replace(/.*\//, '')}`)),
  },
  'a comment': { reads: true, beside: (place) => `# ${file(place)}\n` },
  'a file that is not Terraform': {
    reads: true,
    files: (place) => ({ 'README.md': `See ${place}.\n` }),
  },
  'a function around file()': {
    reads: true,
    beside: (place) => other(`trimspace(${file(place)})`),
  },
  templatefile: {
    reads: true,
    beside: (place) => local(`templatefile("${D}{path.module}/${place}", {})`),
  },
  'a path from the root module': {
    reads: true,
    beside: (place) => local(`filemd5("${D}{path.root}/${place}")`),
  },
  'a path from the working directory': {
    reads: true,
    beside: (place) => local(`file("./${place}")`),
  },
  'every prompt of a folder': {
    reads: true,
    beside: () =>
      local(
        `[for each in fileset(path.module, "**/*.md") : file("${D}{path.module}/${D}{each}")]`,
      ),
  },
  'a fileset of the folder': {
    reads: true,
    beside: () => local(`fileset("${D}{path.module}/prompts", "**")`),
  },
  'a variable': { reads: true, beside: () => local('file(var.path)') },
  'a path that ends in a name of its own': {
    reads: true,
    beside: (place) =>
      local(`file("${D}{local.folder}/${place.replace(/^prompts\//, '')}")`),
  },
  'a provider that uploads the file': {
    reads: true,
    beside: (place) =>
      `resource "aws_s3_object" "prompt" {\n  source = "${D}{path.module}/${place}"\n}\n`,
  },
  'a provider that packs the folder': {
    reads: true,
    beside: () =>
      `data "archive_file" "all" {\n  source_dir = "${D}{path.module}/prompts"\n}\n`,
  },
  'another file of the module': {
    reads: true,
    files: (place) => ({ 'other.tf': other(file(place)) }),
  },
  'a module inside': {
    reads: true,
    files: (place) => ({ 'more/main.tf': other(file(`../${place}`)) }),
  },
  'a module elsewhere': {
    reads: true,
    files: (place) => ({
      '../elsewhere/main.tf': other(file(`../spotlight/${place}`)),
    }),
  },
  'a file that Spotlight does not read': {
    reads: true,
    files: () => ({ '../elsewhere/main.tofu': '' }),
  },
  'a file in JSON': { reads: true, files: () => ({ 'more.tf.json': '{}' }) },
  'a link that Terraform reads': {
    reads: true,
    beside: () => other(file('linked/build.md')),
    links: ['linked'],
  },
  'only a link that Terraform does not read': {
    reads: false,
    beside: () => other(file('prompts/core/other/plan.md')),
    links: ['CLAUDE.md', 'linked'],
  },
  'only files beside it': {
    reads: false,
    beside: () =>
      [
        other(file('prompts/core/other/plan.md')),
        `resource "x" "y" {
  a = file("${D}{path.module}/prompts/core/delivery/../plan.md")
  b = templatefile("${D}{path.module}/${D}{var.name}.json", { a = "b/c" })
  c = fileset("${D}{path.module}/templates", "**")
  d = "https://example.com/${D}{var.name}/plan.txt"
  e = split("/", var.name)
}
`,
      ].join('\n'),
    files: (place) => ({
      '../README.md': place,
      '.terraform.lock.hcl': '# nothing\n',
      '../elsewhere/.terraform.lock.hcl': '# nothing\n',
    }),
  },
};

const readerOf = ({ reader }: History): Reader =>
  READERS[reader] ?? { reads: true };

const readFile = (history: History): string =>
  (readerOf(history).ofDescription ? history.description : null) ??
  history.place;

const readBy = (history: History): Files =>
  Object.fromEntries(
    Object.entries(readerOf(history).files?.(readFile(history)) ?? {}).map(
      ([path, content]) => [inFolder(history.folder, path), content],
    ),
  );

const mainText = (
  history: History,
  prompt: string,
  described: string | null,
): string => {
  const own = line('delivery', [
    `prompt = ${file(prompt)} # the prompt`,
    ...(described === null ? [] : [`description = ${file(described)}`]),
  ]);
  const beside = readerOf(history).beside?.(readFile(history));

  return beside === undefined ? own : `${own}\n${beside}`;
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

// What some readers read is only the file of the prompt; these may read any other as well.
const READS_ALL = new Set([
  'every prompt of a folder',
  'a fileset of the folder',
  'a variable',
  'a path that a function puts together',
  'a path in pieces',
  'a provider that packs the folder',
  'a module elsewhere',
  'a file that Spotlight does not read',
  'a file in JSON',
  'a link that Terraform reads',
]);

const isRead = (history: History, path: string): boolean =>
  readerOf(history).reads &&
  (path === readFile(history) || READS_ALL.has(history.reader));

// The file each new text belongs in: the station's own if nothing else can read it, else the first name that is free.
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
      Object.keys(READERS).flatMap((reader) =>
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
    ({ folder, taken, reader, description }) =>
      (description !== null || !READERS[reader].ofDescription) &&
      (reader === 'nothing' ||
        (folder === 'spotlight/' && taken.length !== 1) ||
        // At the root of the repository, nothing is elsewhere.
        (folder === '' &&
          taken.length === 0 &&
          !reader.includes('elsewhere') &&
          reader !== 'only files beside it' &&
          reader !== 'a file that Spotlight does not read')),
  )
  .map((each, at) => ({
    ...each,
    unread: at % 2 === 1,
    crlf: (['none', 'texts', 'all'] as const)[at % 3] ?? 'none',
    wanted: WANTED[at % 5] ?? '',
  }));

oracleProperty({
  id: 'config-files-prompt-file',
  law: {
    statement:
      'A new prompt or description goes into the file the station reads it from, if that is the station’s own and nothing else can read it: its name stands nowhere else in the files that Spotlight read, not even in a comment, and no path that Terraform works out can lead to it. What Spotlight cannot tell counts as a reader, such as Terraform outside the folder. Otherwise the text goes into a new file under the station’s own name, with a number behind it while the repository has a file of that name, also one that Spotlight does not read, and the station reads that one. No other file changes, so whatever else reads a prompt says what it said. Undone, every attribute says what it said before.',
    authority:
      "hcl-edit.spec.ts: 'writes a changed prompt to the station’s own file, leaving a file another station reads alone' and 'edits the station’s own prompt file in place, and picks a free name when the usual one is taken'. What Terraform says is in hcl/answers.jsonl, from the reader inside Terraform 1.17.0: hcl/answers.go.txt says how.",
    limits:
      'One station with a prompt and at most one description, one other reader, three folders, up to two taken names, and five texts and three kinds of line ends that take turns instead of meeting every other choice. A new file that is undone stays behind. Outside the folder only Terraform files and links count as readers: a script there that reads a prompt is not looked for. A new file inside a folder that a fileset reads may be read there as well.',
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
    const inRepository = (paths: readonly string[]) =>
      paths.map((each) => inFolder(history.folder, each));
    const unread = {
      links: inRepository(readerOf(history).links ?? []),
      files: history.unread ? inRepository(history.taken) : [],
    };
    const edit = await asked(path, before, { from, to }, unread);

    observe('edit', edit);

    if ('files' in edit) {
      const after = { ...before, ...edit.files };

      observe('settled', await asked(path, after, { from: to, to }, unread));
      observe(
        'undone',
        await asked(path, after, { from: to, to: from }, unread),
      );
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
      corrupt: saying('edit', {
        files: {},
        unchecked: [],
        drifted: [],
        cautions: [],
      }),
    },
    {
      name: 'it is written once more',
      law: 'nothing is left to do',
      history: { enumerated: 0 },
      corrupt: saying('settled', {
        files: { 'main.tf': '' },
        unchecked: [],
        drifted: [],
        cautions: [],
      }),
    },
  ],
});
