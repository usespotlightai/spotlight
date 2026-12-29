// Not every Terraform file can be edited: a value may come from a variable, a block may be there twice, somebody may
// have changed the same line. Spotlight says why, and writes nothing.
//
//   station {
//     model  = var.model     # another model? no: Terraform works this one out
//     effort = "low"         # another effort? yes, and it says that it could not check the model
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  APPLIED,
  asked,
  type Fields,
  fileText,
  isKept,
  LINE,
  type Lines,
  outcomeIn,
  type Request,
  STATION,
  type Unread,
  type Written,
} from './config-file-edits';
import { noting, saying, seen } from './histories';
import { type Files, terraformAfter } from './terraform-answers';

const D = '$';
const PATH = 'spotlight/main.tf';

interface Change {
  // What the edit writes, by where Terraform finds it.
  readonly says: Fields;
  readonly name: string;
  // The attributes that change, as a refusal names them.
  readonly of: readonly string[];
  readonly on: 'station' | 'line';
  readonly request: Request;
  // Puts « and » around what the change may write anew.
  readonly marked: (text: string) => string;
}

interface Refusal {
  readonly refused: string;
  readonly of: string | null;
}

interface Trouble {
  readonly name: string;
  readonly written?: Written;
  readonly text?: (text: string) => string;
  readonly files?: Files;
  readonly unread?: Unread;
  // Why this change cannot be made; null when the trouble is not in its way.
  readonly refuses: (change: Change) => Refusal | null;
  readonly unchecked?: readonly string[];
  readonly drifted?: readonly string[];
  // What the pull request has to say.
  readonly cautions?: (change: Change) => readonly string[];
}

// By their names.
interface History {
  readonly change: string;
  readonly troubles: readonly string[];
}

const JUDGE = {
  claims: ['It builds.', 'It runs.'],
  passThreshold: 1,
  mustHold: [],
};

const WANTED: Fields = {
  prompt: 'Ship.\n',
  harness: 'qa',
  model: 'opus',
  effort: 'high',
  profile: 'small',
  skills: ['new'],
  tools: ['github.merge'],
  decisions: false,
};

const STATION_HEAD = 'station   {   # the one that builds';

const inStation = (from: RegExp, to: string) => (text: string) => {
  const at = Math.max(text.indexOf(STATION_HEAD), 0);

  return `${text.slice(0, at)}${text.slice(at).replace(from, to)}`;
};

const fields = (...names: readonly string[]): Change => ({
  name: names.join(' and '),
  of: names,
  on: 'station',
  request: {
    from: APPLIED,
    to: {
      ...APPLIED,
      ...Object.fromEntries(names.map((each) => [each, WANTED[each]])),
    },
  },
  says: Object.fromEntries(
    names.map((each) => [`${STATION}/${each}`, WANTED[each]]),
  ),
  marked: (text) =>
    names.reduce(
      (marked, each) =>
        inStation(new RegExp(`(\\n    ${each} = )(.*)`), '$1«$2»')(marked),
      text,
    ),
});

const judged = (
  name: string,
  judge: Fields,
  marked: Change['marked'],
): Change => ({
  name,
  of: [name],
  on: 'station',
  request: { from: APPLIED, to: { ...APPLIED, judge: { ...JUDGE, ...judge } } },
  says: Object.fromEntries(
    Object.values(judge).map((each) => [
      `${STATION}/${name.replace('.', '/')}`,
      each,
    ]),
  ),
  marked,
});

const CEILING: Change = {
  name: "the line's search ceiling",
  of: ['search.ceiling'],
  on: 'line',
  request: { raise: { ceiling: 'search', onStation: false, from: 5, to: 12 } },
  says: { [`${LINE}/search/ceiling`]: 12 },
  marked: (text) => text.replace(/(\n {2}search \{\s*ceiling = )5/, '$1«5»'),
};
const MONTH: Change = {
  name: 'a first monthly ceiling',
  of: ['search.monthly_ceiling'],
  on: 'line',
  request: {
    raise: { ceiling: 'search_month', onStation: false, from: null, to: 200 },
  },
  says: { [`${LINE}/search/monthly_ceiling`]: 200 },
  marked: (text) => text.replace(/(\n {2}search \{\n {4}ceiling = .*)/, '$1«»'),
};
const CHECK_CEILING: Change = {
  name: 'the replay_check ceiling',
  of: ['replay_check.ceiling'],
  on: 'line',
  request: {
    raise: { ceiling: 'replay_check', onStation: false, from: 10, to: 12 },
  },
  says: { [`${LINE}/replay_check/ceiling`]: 12 },
  marked: (text) =>
    text.replace(/(replay_check \{\n {4}ceiling = )10/, '$1«10»'),
};
const STATION_CEILING: Change = {
  name: "the station's search ceiling",
  of: ['station.search.ceiling'],
  on: 'station',
  request: { raise: { ceiling: 'search', onStation: true, from: 2.5, to: 12 } },
  says: { [`${STATION}/search/ceiling`]: 12 },
  marked: (text) => text.replace('ceiling = 2.5', 'ceiling = «2.5»'),
};

const CLAIMS = judged(
  'judge.claims',
  { claims: ['It ships.'] },
  inStation(/(claims = )(.*)/, '$1«$2»'),
);
const MUST_HOLD = judged(
  'judge.must_hold',
  { mustHold: ['It runs.'] },
  inStation(/(\n {6}# the last word)/, '«»$1'),
);

const FIELD_CHANGES: readonly Change[] = [
  ...Object.keys(WANTED).map((each) => fields(each)),
  fields('prompt', 'model'),
  fields('model', 'skills'),
  CLAIMS,
  MUST_HOLD,
];
const RAISES: readonly Change[] = [
  CEILING,
  MONTH,
  CHECK_CEILING,
  STATION_CEILING,
];

const always =
  (refused: string, of: string | null = null) =>
  (): Refusal => ({ refused, of });

const onStation =
  (refused: string) =>
  ({ on }: Change): Refusal | null =>
    on === 'station' ? { refused, of: null } : null;

const BROKEN: readonly string[] = [
  'locals {',
  '}',
  'locals {\n  a = [1 2]\n}',
  'locals {\n  a = "\\q"\n}',
  'locals {\n  a = "\\U00110000"\n}',
  'locals {\n  a = "\\ud83d"\n}',
  `locals {\n  a = "${D}{var.x}\\UFFFFFFFF"\n}`,
  'locals {\n  a = <<EOT\n}',
  'locals {\n  a = \n}',
  'locals {\n  a = 1\n  a = 2\n}',
  'locals {\n  a = 1 b = 2\n}',
  'locals { a = 1, b = 2 }',
  'locals {\n  a = 1 }',
  'locals\n{\n}',
  'locals {\n  a = "b\nc"\n}',
  'a = "${',
  '<<<<<<< HEAD',
];

const LINE_HEAD = /^resource {3}"spotlight_line".*$/m;
const lineCopy = (text: string): string =>
  `${text}\nresource "spotlight_line" "again" {\n  team_id = spotlight_team.core.id\n  key = "delivery"\n}`;

const used = (calls: readonly string[]): string =>
  calls.map((each, at) => `module "m${at}" {\n  ${each}\n}\n`).join('');

// The line alone, of a team that it does not declare.
const ofTeam = (text: string, team: string): string =>
  text
    .replace(/^resource "spotlight_line"[^]*?\n\}\n/gm, '')
    .replace('team_id=spotlight_team.core.id', `team_id=${team}`);

const TEAM = 'team_id=spotlight_team.core.id';
const teamed = (
  team: string,
  declared: string,
  refuses: Trouble['refuses'] = () => null,
): Trouble => ({
  name: `a line of ${team}${declared === '' ? '' : `, with ${declared}`}`,
  text: (text) => `${text.replace(TEAM, `team_id=${team}`)}\n${declared}`,
  refuses,
});
// Nobody but Terraform can tell whose the only line with the key is.
const unowned = (name: string, text: (text: string) => string): Trouble => ({
  name,
  text,
  refuses: () => null,
  cautions: () => ['owner-unknown'],
});
const overridden = (
  name: string,
  body: string,
  refuses: Trouble['refuses'],
  label = 'core_delivery',
): Trouble => ({
  name: `an override file that sets ${name}`,
  files: {
    'spotlight/main_override.tf': `resource "spotlight_line" "${label}" {\n${body}\n}\n`,
  },
  refuses,
});

const OWNERS: readonly Trouble[] = [
  // The label of a resource says nothing, its key does.
  teamed('spotlight_team.growth.id', '', always('block-not-found')),
  {
    name: 'a team that is only labelled as the right one',
    text: (text) => text.replace('key  = "core"', 'key  = "other"'),
    refuses: always('block-not-found'),
  },
  teamed(
    'spotlight_team.renamed.id',
    'resource "spotlight_team" "renamed" {\n  key = "core"\n}',
  ),
  teamed('"team-core"', ''),
  teamed('"team-growth"', '', always('block-not-found')),
  teamed(
    'data.spotlight_team.found.id',
    'data "spotlight_team" "found" {\n  key = "core"\n}',
  ),
  teamed(
    'data.spotlight_team.core.id',
    'data "spotlight_team" "core" {\n  key = "growth"\n}',
    always('block-not-found'),
  ),
  ...[
    'var.team_id',
    'module.teams.core',
    'local.ids["core"]',
    'spotlight_team.missing.id',
    'data.spotlight_team.missing.id',
  ].map((team) =>
    unowned(`only a line of ${team}`, (text) => ofTeam(text, team)),
  ),
  unowned('only a line of a team whose key Terraform works out', (text) =>
    ofTeam(text, 'spotlight_team.core.id').replace(
      'key  = "core"',
      'key  = var.key',
    ),
  ),
  unowned('only a line without a team', (text) =>
    ofTeam(text, 'x').replace('  team_id=x\n', ''),
  ),
  unowned('only a line of another provider', (text) =>
    ofTeam(text, 'spotlight_team.core.id').replace(
      TEAM,
      `provider = spotlight.other\n  ${TEAM}`,
    ),
  ),
  {
    name: 'the line again in another file of the module, under another name',
    files: {
      'spotlight/again.tf':
        'resource "spotlight_line" "again" {\n  team_id = "team-core"\n  key = "delivery"\n}\n',
    },
    refuses: always('blocks-ambiguous'),
  },
  {
    name: 'the line only in another file of the module',
    text: (text) => text.replace('  key="delivery"', '  key="shipping"'),
    files: {
      'spotlight/again.tf':
        'resource "spotlight_line" "again" {\n  team_id = spotlight_team.core.id\n  key = "delivery"\n}\n',
    },
    refuses: always('block-not-found'),
  },
  {
    name: 'the line of another team in another file of the module',
    files: {
      'spotlight/again.tf':
        'resource "spotlight_line" "again" {\n  team_id = spotlight_team.growth.id\n  key = "delivery"\n}\n',
    },
    refuses: () => null,
  },
  overridden(
    'the station',
    '  station {\n    key = "build"\n    model = "haiku"\n  }',
    onStation('edit-failed'),
  ),
  overridden('the search block', '  search {\n    ceiling = 7\n  }', ({ of }) =>
    of.some((each) => each.startsWith('search.'))
      ? { refused: 'edit-failed', of: null }
      : null,
  ),
  ...['key = "x"', 'team_id = var.x', 'count = 2'].map((set) =>
    overridden(set, `  ${set}`, always('edit-failed')),
  ),
  overridden('the name', '  name = "Delivery"', () => null),
  overridden('another line', '  key = "x"', () => null, 'core_other'),
  {
    name: 'a dynamic station beside the station',
    text: (text) =>
      text.replace(
        '  lifecycle',
        '  dynamic "station" {\n    for_each = var.more\n    content {\n      key = station.value\n    }\n  }\n  lifecycle',
      ),
    refuses: () => null,
    cautions: ({ on }) => (on === 'station' ? ['dynamic-stations'] : []),
  },
  {
    name: 'another line that stands for several',
    text: (text) =>
      `${text}\nresource "spotlight_line" "many" {\n  team_id = spotlight_team.core.id\n  key = each.key\n  for_each = var.more\n}`,
    refuses: () => null,
  },
  // One block, several lines.
  ...[
    'for_each = var.teams',
    'for_each = var.on ? { a = 1 } : {}',
    'count = 2',
    'count = length(var.teams)',
    'count = var.on ? 2 : 0',
    'count = var.on ? 1 : var.many',
    'count = var.on ? 5 : var.off ? 1 : 0',
    'count = 3 + (var.on ? 1 : 0)',
    'count = var.on /* " */ ? 5 : var.off /* " */ ? 1 : 0',
  ].map((repeats): Trouble => ({
    name: `${repeats} on the line`,
    text: (text) => text.replace(LINE_HEAD, `$&\n  ${repeats}`),
    refuses: always('blocks-ambiguous'),
  })),
  ...(
    [
      ['once with for_each', [`source = "../"\n  for_each = var.teams`]],
      ['once with count', ['source = "../"\n  count = 2']],
      [
        'twice, each time or not',
        [
          'source = "../"\n  count = var.on ? 1 : 0',
          'source = "../"\n  count = var.on ? 0 : 1',
        ],
      ],
      ['twice', ['source = "./.."', 'source = "../../spotlight"']],
    ] as const
  ).map(([name, calls]): Trouble => ({
    name: `a module that is used ${name}`,
    files: { 'spotlight/example/main.tf': used(calls) },
    refuses: always('blocks-ambiguous'),
  })),
  {
    name: 'a module that is used once by one that is used twice',
    files: {
      'spotlight/a/main.tf': used(['source = "../"']),
      'spotlight/a/b/main.tf': used(['source = "../"', 'source = "./.."']),
    },
    refuses: always('blocks-ambiguous'),
  },
  // What looks like it, and is one line, or none.
  ...[
    'var.on ? 1 : 0',
    'var.on ? 0 : 1',
    'var.on == "a ? 5 : 6" && !(var.off)?1:0',
  ].flatMap((count): readonly Trouble[] => [
    {
      name: `count = ${count} on the line`,
      text: (text) => text.replace(LINE_HEAD, `$&\n  count = ${count}`),
      refuses: () => null,
    },
    {
      name: `a module that is used with count = ${count}`,
      files: {
        'spotlight/example/main.tf': used([
          `source = "../"\n  count = ${count}`,
        ]),
      },
      refuses: () => null,
    },
  ]),
  {
    name: 'a module that is used once, and others that are used often',
    files: {
      'spotlight/example/main.tf': used([
        'source = "../"',
        'source = "../other"\n  for_each = var.teams',
        'source = "acme/spotlight"\n  count = 2',
        'source = var.source',
      ]),
    },
    refuses: () => null,
  },
];

const WHOLE: readonly Trouble[] = [
  ...BROKEN.flatMap((broken): readonly Trouble[] => [
    {
      name: `${JSON.stringify(broken)} at the end`,
      text: (text) => `${text}\n${broken}\n`,
      refuses: always('file-unparsable'),
    },
    {
      name: `${JSON.stringify(broken)} at the start`,
      text: (text) => `${broken}\n${text}`,
      refuses: always('file-unparsable'),
    },
    {
      name: `${JSON.stringify(broken)} in another file beside it`,
      files: { 'spotlight/other.tf': `${broken}\n` },
      refuses: always('file-unparsable'),
    },
    {
      name: `${JSON.stringify(broken)} in the file of another module`,
      files: { 'spotlight/more/other.tf': `${broken}\n`, 'other.tf': broken },
      refuses: () => null,
    },
  ]),
  {
    name: 'a comment without an end',
    text: (text) => `${text}/* no end\n`,
    refuses: always('file-unparsable'),
  },
  {
    name: 'a file without the line',
    text: (text) => text.replace('  key="delivery"', '  key="shipping"'),
    refuses: always('block-not-found'),
  },
  {
    name: 'a line whose key is worked out',
    text: (text) => text.replace('  key="delivery"', '  key=var.key'),
    refuses: always('block-not-found'),
  },
  {
    name: 'the line only in a comment',
    text: (text) =>
      text
        .replace(LINE_HEAD, (head) => `/* ${head}`)
        .replace('output', '*/\noutput'),
    refuses: always('block-not-found'),
  },
  {
    name: 'an empty file',
    text: () => '',
    refuses: always('block-not-found'),
  },
  {
    name: 'the line twice',
    text: lineCopy,
    refuses: always('blocks-ambiguous'),
  },
  {
    name: 'two lines of teams that Terraform works out',
    text: (text) =>
      lineCopy(text)
        .replaceAll(
          'spotlight_team.core.id\n  key = "delivery"',
          'var.team\n  key = "delivery"',
        )
        .replace('team_id=spotlight_team.core.id', 'team_id=var.team')
        .replace(LINE_HEAD, 'resource "spotlight_line" "mine" {'),
    refuses: always('blocks-ambiguous'),
  },
  {
    name: 'a line of a team that Terraform works out beside those of others',
    text: (text) =>
      text
        .replace('team_id=spotlight_team.core.id', 'team_id=var.team')
        .replace(LINE_HEAD, 'resource "spotlight_line" "mine" {'),
    refuses: always('blocks-ambiguous'),
  },
  {
    name: 'a line without the station',
    text: (text) =>
      text.replace('    key = "build"\n    kind', '    key = "ship"\n    kind'),
    refuses: onStation('block-not-found'),
  },
  {
    name: 'a station whose key is worked out',
    text: (text) =>
      text.replace(
        '    key = "build"\n    kind',
        '    key = var.key\n    kind',
      ),
    refuses: onStation('block-not-found'),
  },
  {
    name: 'a dynamic station',
    written: {
      whole:
        'dynamic "station" {\n    for_each = var.stations\n    content {\n      key = "build"\n      model = "sonnet"\n    }\n  }',
    },
    refuses: onStation('block-not-found'),
  },
  {
    name: 'the station twice',
    text: (text) =>
      text.replace(
        '  lifecycle',
        '  station {\n    key = "build"\n  }\n  lifecycle',
      ),
    refuses: onStation('blocks-ambiguous'),
  },
];

const WORKED_OUT: readonly string[] = [
  'var.x',
  'local.all["x"]',
  `"${D}{var.x}"`,
  `"a${D}{var.x}b"`,
  'var.on ? "a" : "b"',
  'lower("SONNET")',
  '"%{ if var.on }a%{ endif }"',
  `<<EOT\n${D}{var.x}\nEOT`,
  'spotlight_skill.missing.key',
  'spotlight_skill.careful.name',
];
const WORKED_OUT_FILES: readonly string[] = [
  'file(var.x)',
  'file("prompts/x.md")',
  `file("${D}{path.root}/x.md")`,
  `trimspace(file("${D}{path.module}/x.md"))`,
  `templatefile("${D}{path.module}/x.md", {})`,
];
const WORKED_OUT_LISTS: readonly string[] = [
  'var.x',
  '[var.x]',
  '["careful", var.x]',
  `["careful", "${D}{var.x}"]`,
  '[spotlight_skill.missing.key]',
  'concat(["careful"], ["quick"])',
  '[for each in var.x : each]',
  'toset(["careful", "quick"])',
];

const TEXTS = ['prompt', 'harness', 'model', 'effort', 'profile'];

// Only a change of the same attribute is refused; any other is made, and says what it found.
const inField = (
  field: string,
  text: string,
  refused: 'computed-attribute' | 'base-changed',
): Trouble => ({
  name: `${field} = ${JSON.stringify(text)}`,
  written: { station: { [field]: text } },
  refuses: ({ of }) => (of.includes(field) ? { refused, of: field } : null),
  [refused === 'base-changed' ? 'drifted' : 'unchecked']: [field],
});

const COMPUTED: readonly Trouble[] = [
  ...TEXTS.flatMap((field) =>
    [...WORKED_OUT, ...(field === 'prompt' ? WORKED_OUT_FILES : [])].map(
      (text) => inField(field, text, 'computed-attribute'),
    ),
  ),
  ...['skills', 'tools'].flatMap((field) =>
    WORKED_OUT_LISTS.map((text) => inField(field, text, 'computed-attribute')),
  ),
  inField('decisions', 'var.on', 'computed-attribute'),
  inField('decisions', '!false', 'computed-attribute'),
];

const MOVED: readonly Trouble[] = [
  ...TEXTS.flatMap((field) =>
    ['"another"', '""', 'null', '"SONNET"'].map((text) =>
      inField(field, text, 'base-changed'),
    ),
  ),
  ...['skills', 'tools'].flatMap((field) =>
    [
      '[]',
      '["another"]',
      '["quick", "careful"]',
      '["careful", "quick", "new"]',
    ].map((text) => inField(field, text, 'base-changed')),
  ),
  ...['"Build it."', '"Build it.\\n\\n"'].map((text) =>
    inField('prompt', text, 'base-changed'),
  ),
  inField('decisions', 'false', 'base-changed'),
  inField('decisions', 'null', 'base-changed'),
];

const TWICE: readonly Trouble[] = [
  ...TEXTS,
  'skills',
  'tools',
  'decisions',
].map((field) => ({
  name: `${field} twice`,
  written: { end: `\n    ${field} = null\n    ${field} = null` },
  refuses: always('file-unparsable'),
}));

const MISSING: readonly Trouble[] = [
  ['x.md', 'prompt'],
  // In the repository, but not below the folder of the Terraform file.
  ['../prompts/build.md', 'prompt'],
  ['../../x.md', null],
  ['../../../etc/passwd', null],
].map(([path, of]) => ({
  name: `a prompt in ${path}, which is not there`,
  written: { station: { prompt: `file("${D}{path.module}/${path}")` } },
  files: { 'prompts/build.md': 'Build it.\n' },
  refuses: ({ request }: Change) =>
    'raise' in request ? null : { refused: 'file-missing', of: of ?? null },
}));

// A new prompt needs a new file, and nobody can say which name is free.
const NO_NAME: readonly Trouble[] = (
  [
    ['in a repository that GitHub does not list to the end', { isCut: true }],
    ['beside a link in place of a folder', { links: ['spotlight/prompts'] }],
  ] as const
).map(([name, unread]) => ({
  name: `a prompt in a file, ${name}`,
  written: { station: { prompt: `file("${D}{path.module}/shared.md")` } },
  files: { 'spotlight/shared.md': 'Build it.\n' },
  unread,
  refuses: ({ of }: Change) =>
    of.includes('prompt') ? { refused: 'edit-failed', of: 'prompt' } : null,
}));

// Of the block that holds the change: its values, or the block itself.
const inBlock = (
  name: string,
  written: Written,
  changes: readonly Change[],
  refusal: Refusal,
  noted: Pick<Trouble, 'unchecked' | 'drifted'>,
  text?: Trouble['text'],
): Trouble => ({
  name,
  written,
  refuses: (change) => (changes.includes(change) ? refusal : null),
  ...noted,
  ...(text && { text }),
});

const asJudge = (judge: Lines): Written => ({ judge });
const withoutJudge = (text: string): string =>
  text.replace(/\n {4}judge \{[^]*?\n {4}\}/, '');

const JUDGES: readonly Trouble[] = [
  ...[
    'var.x',
    '["It builds.", var.x]',
    'concat(["It builds."], ["It runs."])',
  ].map((claims) =>
    inBlock(
      `claims = ${claims}`,
      asJudge({ claims }),
      [CLAIMS],
      { refused: 'edit-failed', of: 'judge.claims' },
      { unchecked: ['judge.claims'] },
    ),
  ),
  ...['[]', '["It builds."]', '["It runs.", "It builds."]'].map((claims) =>
    inBlock(
      `claims = ${claims}`,
      asJudge({ claims }),
      [CLAIMS],
      { refused: 'base-changed', of: 'judge.claims' },
      { drifted: ['judge.claims'] },
    ),
  ),
  inBlock(
    'must_hold = var.x',
    asJudge({ must_hold: 'var.x' }),
    [MUST_HOLD],
    { refused: 'edit-failed', of: 'judge.must_hold' },
    { unchecked: ['judge.must_hold'] },
  ),
  inBlock(
    'must_hold = ["It builds."]',
    asJudge({ must_hold: '["It builds."]' }),
    [MUST_HOLD],
    { refused: 'base-changed', of: 'judge.must_hold' },
    { drifted: ['judge.must_hold'] },
  ),
  inBlock(
    'pass_threshold = 0.5',
    asJudge({ pass_threshold: '0.5' }),
    [],
    { refused: '', of: null },
    { drifted: ['judge.pass_threshold'] },
  ),
  inBlock(
    'no judge',
    {},
    [CLAIMS, MUST_HOLD],
    { refused: 'base-changed', of: 'judge' },
    { drifted: ['judge'] },
    withoutJudge,
  ),
  inBlock(
    'two judges',
    {},
    [CLAIMS, MUST_HOLD],
    { refused: 'base-changed', of: 'judge' },
    { drifted: ['judge'] },
    (text) =>
      text.replace('    judge {', '    judge { claims = [] }\n    judge {'),
  ),
  inBlock(
    'a dynamic judge',
    {},
    [CLAIMS, MUST_HOLD],
    { refused: 'base-changed', of: 'judge' },
    { drifted: ['judge'] },
    (text) =>
      withoutJudge(text).replace(
        '    search {\n      ceiling = 2.5',
        '    dynamic "judge" {\n      for_each = [1]\n      content {\n        claims = ["It builds.", "It runs."]\n      }\n    }\n    search {\n      ceiling = 2.5',
      ),
  ),
  inBlock(
    'a judge on one line',
    {},
    [MUST_HOLD],
    { refused: 'edit-failed', of: 'judge.must_hold' },
    {},
    (text) =>
      withoutJudge(text).replace(
        '    search {\n      ceiling = 2.5',
        '    judge { claims = ["It builds.", "It runs."] }\n    search {\n      ceiling = 2.5',
      ),
  ),
];

// The comment would have to go, or nobody can say where to.
const COMMENTED: readonly Trouble[] = [
  // Somebody else may read that file, so the new prompt gets one of its own.
  ...[
    `file(/* why */ "${D}{path.module}/shared.md")`,
    `file(\n      # why\n      "${D}{path.module}/shared.md"\n    )`,
  ].map((prompt): Trouble => ({
    name: `prompt = ${JSON.stringify(prompt)}`,
    written: { station: { prompt } },
    files: { 'spotlight/shared.md': 'Build it.\n' },
    refuses: ({ of }) =>
      of.includes('prompt') ? { refused: 'edit-failed', of: 'prompt' } : null,
  })),
  ...[
    '["careful", /* two */ "quick"]',
    '[ # both\n      "careful", "quick"]',
    '[\n      "careful", # one\n      "quick",\n    ]',
    '[\n      # one\n      "careful",\n      "quick",\n    ]',
    '[\n      "careful",\n      "quick" # two\n    ]',
    '[\n      "careful",\n      # two\n      "quick",\n    ]',
    '[\n      ("careful" /* one */),\n      "quick",\n    ]',
    '[\n      "careful"\n      , # one\n      "quick",\n    ]',
  ].map((skills): Trouble => ({
    name: `skills = ${JSON.stringify(skills)}`,
    written: { station: { skills } },
    refuses: ({ of }) =>
      of.includes('skills') ? { refused: 'edit-failed', of: 'skills' } : null,
  })),
  ...[
    '["It builds.", /* two */ "It runs."]',
    '[\n        "It builds.", # one\n        "It runs.",\n      ]',
  ].map((claims) =>
    inBlock(
      `claims = ${JSON.stringify(claims)}`,
      asJudge({ claims }),
      [CLAIMS],
      { refused: 'edit-failed', of: 'judge.claims' },
      {},
    ),
  ),
];

const lineBlocks = (
  search: string,
  check = 'replay_check {\n    ceiling = 10\n  }',
): Written => ({ line: `${search}\n  ${check}` });

const CEILINGS: readonly Trouble[] = [
  inBlock(
    'a search ceiling of 6',
    lineBlocks('search {\n    ceiling = 6\n  }'),
    [CEILING],
    { refused: 'base-changed', of: 'search.ceiling' },
    {},
  ),
  inBlock(
    'a search ceiling that is worked out',
    lineBlocks('search {\n    ceiling = var.x\n  }'),
    [CEILING],
    { refused: 'edit-failed', of: 'search.ceiling' },
    {},
  ),
  inBlock(
    'no search block',
    lineBlocks(''),
    [CEILING, MONTH],
    { refused: 'base-changed', of: 'search' },
    {},
  ),
  inBlock(
    'two search blocks',
    lineBlocks(
      'search {\n    ceiling = 5\n  }\n  search {\n    ceiling = 5\n  }',
    ),
    [CEILING, MONTH],
    { refused: 'base-changed', of: 'search' },
    {},
  ),
  inBlock(
    'a dynamic search block',
    lineBlocks(
      'dynamic "search" {\n    for_each = [1]\n    content {\n      ceiling = 5\n    }\n  }',
    ),
    [CEILING, MONTH],
    { refused: 'base-changed', of: 'search' },
    {},
  ),
  inBlock(
    'a search block on one line',
    lineBlocks('search { ceiling = 5 }'),
    [MONTH],
    { refused: 'edit-failed', of: 'search.monthly_ceiling' },
    {},
  ),
  {
    name: 'a search block without attributes',
    written: lineBlocks('search {\n  }'),
    refuses: (change) =>
      change === MONTH
        ? { refused: 'edit-failed', of: 'search.monthly_ceiling' }
        : change === CEILING
          ? { refused: 'base-changed', of: 'search.ceiling' }
          : null,
  },
  inBlock(
    'a replay_check ceiling of 9',
    lineBlocks(
      'search {\n    ceiling = 5\n  }',
      'replay_check {\n    ceiling = 9\n  }',
    ),
    [CHECK_CEILING],
    { refused: 'base-changed', of: 'replay_check.ceiling' },
    {},
  ),
  inBlock(
    "a station's search ceiling that is worked out",
    { search: 'ceiling = var.x' },
    [STATION_CEILING],
    { refused: 'edit-failed', of: 'search.ceiling' },
    {},
  ),
  inBlock(
    "a station's search ceiling of 3",
    { search: 'ceiling = 3' },
    [STATION_CEILING],
    { refused: 'base-changed', of: 'search.ceiling' },
    {},
  ),
];

// Two troubles at once: every reason is a right one, and what is no reason is noted.
const TOGETHER = [
  ...COMPUTED,
  ...MOVED,
  ...JUDGES,
  ...COMMENTED,
  ...TWICE,
  ...MISSING,
].filter((_each, at) => at % 14 === 0);

const PAIRS = TOGETHER.flatMap((one, at) =>
  TOGETHER.slice(at + 1)
    .filter(
      (other) =>
        one.name.split(' ', 1)[0] !== other.name.split(' ', 1)[0] &&
        !(JUDGES.includes(one) && JUDGES.includes(other)),
    )
    .map((other): readonly Trouble[] => [one, other]),
);

const CHANGES = [...FIELD_CHANGES, ...RAISES];
const TROUBLES = new Map(
  [
    ...WHOLE,
    ...OWNERS,
    ...TWICE,
    ...MISSING,
    ...NO_NAME,
    ...COMPUTED,
    ...MOVED,
    ...JUDGES,
    ...COMMENTED,
    ...CEILINGS,
  ].map((each) => [each.name, each]),
);

const troubled: readonly {
  readonly change: Change;
  readonly troubles: readonly Trouble[];
}[] = [
  ...[...WHOLE, ...OWNERS, ...TWICE, ...MISSING, ...NO_NAME].flatMap(
    (trouble) =>
      [...FIELD_CHANGES, ...RAISES].map((change) => ({
        change,
        troubles: [trouble],
      })),
  ),
  ...[...JUDGES, ...COMMENTED].flatMap((trouble) =>
    FIELD_CHANGES.map((change) => ({ change, troubles: [trouble] })),
  ),
  // Every change that it is in the way of, and two of the others in turn.
  ...[...COMPUTED, ...MOVED].flatMap((trouble, at) =>
    FIELD_CHANGES.filter(
      (change, place) =>
        trouble.refuses(change) !== null ||
        (place - at) % (FIELD_CHANGES.length / 2) === 0,
    ).map((change) => ({ change, troubles: [trouble] })),
  ),
  ...PAIRS.flatMap((troubles) =>
    FIELD_CHANGES.map((change) => ({ change, troubles })),
  ),
  ...CEILINGS.flatMap((trouble) =>
    RAISES.map((change) => ({ change, troubles: [trouble] })),
  ),
];

const histories: readonly History[] = troubled.map(({ change, troubles }) => ({
  change: change.name,
  troubles: troubles.map((each) => each.name),
}));

const changeOf = ({ change }: History): Change =>
  CHANGES.find((each) => each.name === change) ?? CEILING;
const troublesOf = ({ troubles }: History): readonly Trouble[] =>
  troubles.flatMap((each) => TROUBLES.get(each) ?? []);

const NO_MONTH = lineBlocks('search {\n    ceiling = 5\n  }');

// The parts of the file that have to stay, and between them what may be anew.
const partsOf = (history: History): readonly string[] => {
  const change = changeOf(history);
  const troubles = troublesOf(history);
  const written = troubles.reduce<Written>(
    (all, each) => ({
      ...all,
      ...each.written,
      station: { ...all.station, ...each.written?.station },
      judge: { ...all.judge, ...each.written?.judge },
    }),
    change === MONTH ? NO_MONTH : {},
  );
  const text = troubles.reduce(
    (before, each) => each.text?.(before) ?? before,
    `${fileText(written)}\n`,
  );

  return change.marked(text).split(/[«»]/);
};

const is = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

oracleProperty({
  id: 'config-files-refused',
  law: {
    statement:
      'An edit that cannot be made safely is refused with its reason, and no file is written: the file or another one of its module is broken, the line or the station is not there, belongs to another team or is there twice, one block stands for several lines (a count that is 1 or 0 by a condition does not), an override file sets the same again, Terraform works the value out, the value is not the one the edit starts from, an attribute is set twice, a comment would be lost, a prompt file is missing or outside the repository, or nobody can say which file name is free for a new one. What is wrong with a value that the edit does not change is not in the way: the edit is made, says what was meant, touches only its own attribute, and names what it could not check and what changed since. It also says when only Terraform can tell whose the line is, or which other stations it has.',
    authority:
      "hcl-edit.spec.ts: 'does not change what it cannot resolve, and lists what it could not check', 'fails when no block or more than one block has the key', 'fails when the file changed a value the edit changes too' and 'writes the change onto a file that drifted in what it leaves alone, and says what drifted'. hcl-station-source-edits.spec.ts: 'fails when the judge claims are not a plain value in the file'.",
    limits:
      'One trouble at a time, and pairs of some; with two, any of their reasons is a right one. The fields that change are prompt, harness, model, effort, profile, skills, tools and decisions, the claims of the judge, and four ceilings. Not held: messages, the expression a refusal quotes, and the values named beside what changed since.',
  },
  owns: [
    'src/platform/hcl/hcl-edit.ts#editedHclBlock',
    'src/contexts/configuration/infrastructure/terraform/hcl-station-source-edits.ts#HclStationSourceEdits',
    'src/contexts/replays/infrastructure/acl/configuration-station-source.editor.ts#ConfigurationStationSourceEditor',
  ],
  histories,
  label: ({ change, troubles }) => `${change}: ${troubles.join(', and ')}`,
  model: (history) => {
    const change = changeOf(history);
    const troubles = troublesOf(history);
    const reasons = troubles.flatMap((each) => each.refuses(change) ?? []);
    const noted = (what: 'unchecked' | 'drifted') =>
      troubles.flatMap((each) => each[what] ?? []).sort();

    return {
      reasons,
      unchecked: noted('unchecked'),
      drifted: noted('drifted'),
      cautions: troubles.flatMap((each) => each.cautions?.(change) ?? []),
    };
  },
  driver: noting(async (history: History, observe) => {
    const files: Files = Object.fromEntries([
      [PATH, partsOf(history).join('')],
      ...troublesOf(history).flatMap((each) =>
        Object.entries(each.files ?? {}),
      ),
    ]);

    observe(
      'edit',
      await asked(
        PATH,
        files,
        changeOf(history).request,
        troublesOf(history).reduce<Unread>(
          (all, each) => ({ ...all, ...each.unread }),
          {},
        ),
      ),
    );
  }),
  check: (history, observations, owed): Verdict => {
    const { says } = changeOf(history);
    const edit = outcomeIn(observations, 'edit');
    const error = seen(observations, 'error');

    if (!edit || 'refused' in edit) {
      return (
        differs('error', 'no errors', error, null) ??
        differs(
          'edit',
          'nothing is in the way',
          owed.reasons.length > 0,
          true,
        ) ??
        differs(
          'edit',
          'the right reason',
          edit,
          owed.reasons.find((each) => is(each, edit)) ?? owed.reasons[0],
        ) ??
        pass
      );
    }

    return (
      differs('error', 'no errors', error, null) ??
      differs('edit', 'it is refused', owed.reasons, []) ??
      differs(
        'edit',
        'it says what it could not check',
        [...edit.unchecked].sort(),
        owed.unchecked,
      ) ??
      differs(
        'edit',
        'it says what changed since',
        [...edit.drifted].sort(),
        owed.drifted,
      ) ??
      differs(
        'edit',
        'it says what it cannot tell',
        edit.cautions,
        owed.cautions,
      ) ??
      differs(
        'edit',
        'only its own attribute',
        Object.keys(edit.files).length === 1 &&
          isKept(edit.files[PATH] ?? '', partsOf(history)),
        true,
      ) ??
      differs(
        'edit',
        'Terraform says what was meant',
        terraformAfter({
          before: { [PATH]: partsOf(history).join('') },
          after: { [PATH]: edit.files[PATH] ?? '' },
          asked: Object.keys(says).map((each) => `${PATH}/${each}`),
        }),
        { values: Object.values(says) },
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a broken file is edited',
      law: 'it is refused',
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
      name: 'another reason',
      law: 'the right reason',
      history: { enumerated: 0 },
      corrupt: saying('edit', { refused: 'base-changed', of: null }),
    },
  ],
});
