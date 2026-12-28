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

interface Reader {
  // Whether it may read the file of the prompt; what cannot be told counts.
  readonly reads: boolean;
  // All that may read it is outside the folder, where Spotlight does not read.
  readonly isOutside?: true;
  // It reads the file of the description instead.
  readonly ofDescription?: true;
  // In the station itself.
  readonly own?: (place: string) => readonly string[];
  // Behind the line, in its own file.
  readonly beside?: (place: string) => string;
  // Files of the repository, from the folder of the line's file.
  readonly files?: (place: string) => Files;
  readonly links?: readonly string[];
}

interface History {
  // The folder of the Terraform files.
  readonly folder: string;
  readonly place: string;
  // What the reader names, if it is not where the text is now.
  readonly readsAt?: string;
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
  // The change before this one, if there was one.
  readonly first?: string;
  // The files that the changes before made.
  readonly made?: readonly string[];
}

const WANTED: readonly string[] = [
  'Ship.\n',
  '',
  // oxlint-disable-next-line no-template-curly-in-string -- in a file of its own no text means anything to Terraform
  '  Use $$${x} and %%{y}.\n\n\t"é" 😀 \\n\nEOT',
  'One.\nTwo.\n',
  ' ',
];
// What the station says after that.
const NEXT = 'Then this.\n';
const LAST = 'And this.\n';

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

const nameOf = (place: string): string => place.replace(/.*\//, '');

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
  // As Spotlight exports a station with a judge.
  'only the rubric of its judge, of the same name': {
    reads: false,
    own: (place) => [
      'judge {',
      `  rubric = ${file(`judges/core/delivery/${nameOf(place)}`)}`,
      '}',
    ],
    files: (place) => ({
      [`judges/core/delivery/${nameOf(place)}`]: 'It builds.\n',
    }),
  },
  'only files of the same name in other folders': {
    reads: false,
    beside: (place) =>
      [
        other(file(`more/${nameOf(place)}`)),
        local(
          `[file("${D}{path.root}/more/${nameOf(place)}"), trimspace(file("./more/${nameOf(place)}")), file("more/${nameOf(place)}")]`,
        ),
      ].join('\n'),
    files: (place) => ({
      'below/main.tf': other(file(`../more/${nameOf(place)}`)),
    }),
  },
  'only a file with a longer name': {
    reads: false,
    beside: (place) => other(file(place.replace(/([^/]+)$/, 'pre-$1'))),
  },
  'the same path in capitals': {
    reads: true,
    beside: (place) => other(file(place.toUpperCase())),
  },
  'the same path by a detour': {
    reads: true,
    beside: (place) => other(file(`judges/../${place}`)),
  },
  // Where linked leads to prompts/x, this is the prompt.
  'the same name by a detour through a link': {
    reads: true,
    beside: (place) =>
      other(file(`linked/../${place.replace(/^prompts\//, '')}`)),
    links: ['linked'],
  },
  'the same name behind a link': {
    reads: true,
    beside: (place) => other(file(`judges/${nameOf(place)}`)),
    links: ['judges'],
  },
  'the same name in the template of another folder': {
    reads: true,
    beside: (place) =>
      local(`templatefile("${D}{path.module}/more/${nameOf(place)}", {})`),
  },
  'the same name in a folder that Terraform works out': {
    reads: true,
    beside: (place) => local(`file("${D}{var.folder}/more/${nameOf(place)}")`),
  },
  'a comment': { reads: true, beside: (place) => `# ${file(place)}\n` },
  'only texts that name it': {
    reads: false,
    files: (place) => ({
      'README.md': `See ${place}, in $PWD.\n`,
      'prompts/core/delivery/plan.md': `Not ${place}.\n`,
      'notes.txt': place,
    }),
  },
  'a text that may be a template': {
    reads: true,
    files: (place) => ({ 'all.md': `${D}{file("${place}")}\n` }),
  },
  'a text that may be a template of conditions only': {
    reads: true,
    files: (place) => ({ 'all.md': `%{ if true }${place}%{ endif }\n` }),
  },
  'a text that names it and that Terraform reads': {
    reads: true,
    beside: () => local(file('all.md')),
    files: (place) => ({ 'all.md': `See ${place}.\n` }),
  },
  'a script': {
    reads: true,
    files: (place) => ({ 'check.sh': `wc -c ${place}\n` }),
  },
  'a workflow': {
    reads: true,
    files: (place) => ({ '.github/workflows/check.yml': `run: lint ${place}` }),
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
    isOutside: true,
    files: (place) => ({
      '../elsewhere/main.tf': other(file(`../spotlight/${place}`)),
    }),
  },
  'a file that Spotlight does not read': {
    reads: true,
    isOutside: true,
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
  history.readsAt ??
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
    ...(readerOf(history).own?.(readFile(history)) ?? []),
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
  'the same name behind a link',
]);

// The names a new file can get.
const namesOf = (own: string): readonly string[] =>
  [1, 2, 3, 4, 5, 6].map((each) => numbered(own, each));

const isRead = (history: History, path: string): boolean =>
  readerOf(history).reads &&
  !(readerOf(history).isOutside && history.made?.includes(path)) &&
  (path === readFile(history) || READS_ALL.has(history.reader));

// The file each new text belongs in: the station's own if nothing else can read it, with a number or without, else the
// first name that is free.
const placesOf = (
  history: History,
): { readonly prompt: string; readonly description: string | null } => {
  const { folder, place, description, changes } = history;
  const before = filesOf(history);
  const targetOf = (own: string, now: string, other: string | null): string =>
    namesOf(own).includes(now) && !isRead(history, now) && now !== other
      ? now
      : (namesOf(own).find((each) => !(inFolder(folder, each) in before)) ??
        '');

  return {
    prompt: changes.includes('prompt')
      ? targetOf(OWN, place, description)
      : place,
    description:
      description !== null && changes.includes('description')
        ? targetOf(OWN_DESCRIPTION, description, place)
        : description,
  };
};

interface Owed {
  readonly files: Files;
  // What the pull request says of the files that stay behind.
  readonly left: readonly (readonly [string, string, string])[];
}

const owedOf = (history: History): Owed => {
  const { folder, changes } = history;
  const before = filesOf(history);
  const { prompt, description: described } = placesOf(history);
  const candidate = candidateOf(history);
  const main = codeIn(history, mainText(history, prompt, described));
  const texts = changes.map((each): [string, string] => [
    inFolder(folder, (each === 'prompt' ? prompt : described) ?? ''),
    // One line without an end does not say how the lines of a file end.
    each === 'prompt' && history.first?.includes('\n') === false
      ? String(candidate[each])
      : textIn(history, String(candidate[each])),
  ]);

  const files = {
    ...(main === before[`${folder}main.tf`]
      ? {}
      : { [`${folder}main.tf`]: main }),
    ...Object.fromEntries(texts),
  };
  const left = (['prompt', 'description'] as const).flatMap(
    (each): readonly (readonly [string, string, string])[] => {
      const now = each === 'prompt' ? history.place : history.description;
      const then = each === 'prompt' ? prompt : described;

      return now === null || then === null || now === then
        ? []
        : [[each, inFolder(folder, now), inFolder(folder, then)]];
    },
  );

  return { files, left };
};

// The same station with its next change, once that one is in.
const after = (history: History): History => {
  const { prompt, description } = placesOf(history);

  return {
    ...history,
    place: prompt,
    description,
    readsAt: readFile(history),
    taken: [
      ...history.taken,
      ...[history.place, history.description ?? history.place].filter(
        (each) => each !== prompt && each !== description,
      ),
    ],
    wanted: history.wanted === NEXT ? LAST : NEXT,
    first: history.first ?? history.wanted,
    made: [
      ...(history.made ?? []),
      ...[prompt, description ?? prompt].filter(
        (each) => each !== history.place && each !== history.description,
      ),
    ],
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
      'A new prompt or description goes into the file the station reads it from, if that is the station’s own and nothing else can read it: its name stands nowhere else in the files that Spotlight read, not even in a comment, and no path that Terraform works out can lead to it. What Spotlight cannot tell counts as a reader, such as Terraform outside the folder. The name does not count in a Markdown or .txt file, which nobody runs, unless Terraform reads that file, nor in the path of a file() that is certainly another file, such as the rubric of the same name. Otherwise the text goes into a new file under the station’s own name, with a number behind it while the repository has a file of that name, also one that Spotlight does not read, and the station reads that one. The edit says which file stays behind. The next change goes into the new file, so numbers do not pile up. Once that file is merged, Terraform outside the folder, which Spotlight does not read, no longer counts as its reader. What Spotlight reads in the folder still does. No other file changes, so whatever else reads a prompt says what it said. Undone, every attribute says what it said before.',
    authority:
      "hcl-edit.spec.ts: 'writes a changed prompt to the station’s own file, leaving a file another station reads alone' and 'edits the station’s own prompt file in place, and picks a free name when the usual one is taken'. What Terraform says is in hcl/answers.jsonl, from the reader inside Terraform 1.17.0: hcl/answers.go.txt says how.",
    limits:
      'One station with a prompt and at most one description, one other reader, three folders, up to two taken names, and five texts and three kinds of line ends that take turns instead of meeting every other choice. A new file that is undone stays behind. Outside the folder only Terraform files and links count as readers: a script there that reads a prompt is not looked for. A script that puts the name together is not seen in any folder. A new file inside a folder that a fileset reads may be read there as well.',
  },
  owns: [
    'src/platform/hcl/hcl-edit.ts#editedHclBlock',
    'src/contexts/configuration/infrastructure/terraform/hcl-station-source-edits.ts#HclStationSourceEdits',
    'src/contexts/replays/infrastructure/acl/configuration-station-source.editor.ts#ConfigurationStationSourceEditor',
  ],
  histories,
  label: (history) => JSON.stringify(history),
  model: (history) => ({
    first: owedOf(history),
    next: owedOf(after(history)),
    last: owedOf(after(after(history))),
  }),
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
      const written = { ...before, ...edit.files };
      const changed = (one: History): Fields => ({
        ...to,
        ...Object.fromEntries(
          history.changes.map((each) => [each, candidateOf(one)[each]]),
        ),
      });
      const second = changed(after(history));
      // Merged, its new files are known as Spotlight's.
      const since = {
        ...unread,
        made: edit.left.flatMap(([, , instead]) => instead ?? []),
      };

      observe('settled', await asked(path, written, { from: to, to }, since));

      const next = await asked(path, written, { from: to, to: second }, since);

      observe('next', next);

      if ('files' in next) {
        observe(
          'last',
          await asked(
            path,
            { ...written, ...next.files },
            { from: second, to: changed(after(after(history))) },
            {
              ...since,
              made: [
                ...since.made,
                ...next.left.flatMap(([, , instead]) => instead ?? []),
              ],
            },
          ),
        );
      }
      observe(
        'undone',
        await asked(path, written, { from: to, to: from }, since),
      );
    }
  }),
  check: (history, observations, { first: owed, next, last }): Verdict => {
    const before = filesOf(history);
    const filesIn = (name: string): Files | null => {
      const outcome = outcomeIn(observations, name);

      return outcome && 'files' in outcome ? outcome.files : null;
    };
    const edit = filesIn('edit');
    const leftIn = (name: string) => {
      const outcome = outcomeIn(observations, name);

      return outcome && 'files' in outcome ? outcome.left : null;
    };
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
    const written = { ...before, ...owed.files };
    const saidAfter = said(written);
    const saidUndone = said({
      ...written,
      ...filesIn('undone'),
    });

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs('edit', 'only the files that are its own', edit, owed.files) ??
      differs(
        'edit',
        'it says which file stays behind',
        leftIn('edit'),
        owed.left,
      ) ??
      differs(
        'edit',
        'Terraform says what was meant',
        saidAfter,
        says(candidateOf(history)),
      ) ??
      differs('settled', 'nothing is left to do', filesIn('settled'), {}) ??
      differs(
        'next',
        'the next change goes where the first one went',
        filesIn('next'),
        next.files,
      ) ??
      differs(
        'next',
        'it says which file stays behind',
        leftIn('next'),
        next.left,
      ) ??
      differs(
        'last',
        'and so does every one after it',
        filesIn('last'),
        last.files,
      ) ??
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
        left: [],
        moved: [],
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
        left: [],
        moved: [],
      }),
    },
  ],
});
