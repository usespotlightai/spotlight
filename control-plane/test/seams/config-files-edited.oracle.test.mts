// The search found a better station, and Spotlight writes it into the customer's Terraform file. The pull request
// holds that change, and nothing else.
//
//   station {
//     model  = "sonnet"   # cheap      →  model  = "opus"   # cheap
//     prompt = <<EOT                   →  as it was, and so is every other byte
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  APPLIED,
  asked,
  BESIDE,
  type Fields,
  fileText,
  isKept,
  withoutCarriage,
  LINE,
  outcomeIn,
  PROMPT,
  type Raise,
  type Request,
  STATION,
  type Written,
} from './config-file-edits';
import { noting, saying, seen } from './histories';
import { terraformAfter } from './terraform-answers';

const PATH = 'spotlight/main.tf';
const D = '$';

interface Style {
  readonly crlf: boolean;
  readonly indent: '  ' | '\t' | '    ';
  // With a byte order mark and no line break at its end, as some editors leave it.
  readonly bare: boolean;
}

interface Change {
  readonly name: string;
  // The file, with « and » around what the edit may write anew; « and » alone where it may add.
  readonly written: Written;
  readonly request: Request;
  // What Terraform says of the changed attributes, before and after.
  readonly says: Readonly<Record<string, readonly [unknown, unknown]>>;
  // Undone, the file is byte for byte the one from before.
  readonly undoes?: true;
  // What a new value is written as: the name of the resource that has it.
  readonly names?: string;
  // The comments that stay while another item takes the place of theirs, each with the two items.
  readonly moves?: readonly (readonly [string, string, string, string])[];
}

interface History {
  readonly style: Style;
  readonly change: Change;
}

// Terraform joins a letter and its accent.
const joined = (value: unknown): unknown =>
  typeof value === 'string' ? value.normalize('NFC') : value;

const changed = (
  written: Written,
  from: Fields,
  to: Fields,
  more: Pick<Change, 'undoes' | 'names' | 'moves'> = {},
): Change => ({
  name: `${JSON.stringify(written)} from ${JSON.stringify(from)} to ${JSON.stringify(to)}`,
  written,
  request: { from: { ...APPLIED, ...from }, to: { ...APPLIED, ...to } },
  says: Object.fromEntries(
    Object.keys({ ...from, ...to }).map((field) => [
      `${STATION}/${field}`,
      [
        joined((field in from ? from : APPLIED)[field] ?? null),
        joined((field in to ? to : APPLIED)[field] ?? null),
      ],
    ]),
  ),
  ...more,
});

const PROMPT_FORMS: readonly (readonly [string, true?])[] = [
  ['«"Build it.\\n"»', true],
  ['«"Build it.\\n"» # as before'],
  ['«"Build it.\\n"» /* as\n before */'],
  ['«"\\u0042uild it.\\n"»//'],
  ['«("Build it.\\n")»'],
  ['«<<EOT\nBuild it.\nEOT»'],
  ['«<<-EOT\n      Build it.\n    EOT»'],
];

const PROMPTS: readonly string[] = [
  'Build it.',
  'Build it.\n\n',
  'Ship.\n',
  'Ship.',
  '',
  'One.\nTwo.\n',
  'One.\n\n\nTwo.',
  '\n',
  '\n\n',
  'Say "hi" \\ \\n \\u0041.\n',
  `Use ${D}{x} and %{if y}, ${D}5 at 100% ${D} %.`,
  `Use ${D}${D}{x}, ${D}${D}${D}{x} and %%{if y}, ${D}%{ %${D}{ ${D}${D} %%.`,
  `${D}${D}{x}\n%%{if y}\n%%%{ ${D}${D}${D}${D}{\n`,
  `%${D}`,
  String.raw`\u0024{x} \${D}{x}`,
  `Use ${D}{x}\nand %{if y}, ${D}5 at 100% ${D} %.\n`,
  '# a\n}\n"\n*/\n',
  'EOT\n  EOT1\nEOT2 \n',
  '  indented\n\ttab  \n   \nend\n',
  '  Build it. ',
  ' ',
  '\tTab. \t',
  'é 😀\n\u2028x\u00a0\ny\n',
  'a\r\nb\r\n',
  'a\u0000\u001b\u007f\nb\n',
  '<<EOT\nx\nEOT\n',
  'station {\n  key = "build"\n}\n',
  `${D}\n{x}\n`,
  '« »',
  'Cafe\u0301 e\u0302.\nCaf\u00e9.\n',
  'Cafe\u0301',
];

const list = (...items: readonly string[]): string =>
  items.length === 0
    ? '[]'
    : `[\n${items.map((each) => `      ${each},\n`).join('')}    ]`;

// In another file of the module.
const NEW_SKILL = { names: 'spotlight_skill.core_new.key' };

const CHANGES: readonly Change[] = [
  ...PROMPT_FORMS.flatMap(([prompt, undoes]) =>
    PROMPTS.map((to) =>
      changed(
        { station: { prompt } },
        { prompt: PROMPT },
        { prompt: to },
        undoes && { undoes },
      ),
    ),
  ),
  // The live config has the accent in either form, as somebody applied it or typed it into the web app.
  ...['"Caf\u00e9.\\n"', '"Cafe\u0301.\\n"', '<<EOT\nCafe\u0301.\nEOT'].flatMap(
    (text) =>
      ['Caf\u00e9.\n', 'Cafe\u0301.\n'].map((prompt) =>
        changed(
          { station: { prompt: `«${text}»` } },
          { prompt },
          { prompt: 'Tea.\n' },
        ),
      ),
  ),
  ...[
    '<<-EOT\n      One.\n\n\t  \n\t\n      Two.\n    EOT',
    '<<-EOT\n      One.\n\n\t  \n\t\n      Two.\n      EOT',
  ].map((text) =>
    changed(
      { station: { prompt: `«${text}»` } },
      { prompt: 'One.\n\n\t  \n\t\nTwo.\n' },
      { prompt: 'One.\n' },
    ),
  ),
  ...PROMPTS.map((to) =>
    changed(
      { station: { prompt: null }, end: '«»' },
      { prompt: null },
      { prompt: to },
      { undoes: true },
    ),
  ),
  changed(
    { station: { prompt: '«null»' } },
    { prompt: null },
    { prompt: 'Ship.' },
    { undoes: true },
  ),
  changed(
    { station: { prompt: '«"Build it.\\n"»' } },
    {},
    { prompt: null },
    { undoes: true },
  ),
  ...['«"sonnet"»', '  «"sonnet"»   # cheap', '/* now */ «"sonnet"»'].flatMap(
    (model) =>
      ['opus', null].map((to) =>
        changed({ station: { model } }, {}, { model: to }, { undoes: true }),
      ),
  ),
  changed(
    { station: { effort: null }, end: '«»' },
    { effort: null },
    { effort: 'high' },
    { undoes: true },
  ),
  changed(
    { station: { harness: null, model: null }, end: '«»' },
    { harness: null, model: null },
    { harness: 'dev', model: 'opus' },
    { undoes: true },
  ),
  changed(
    { station: { decisions: null }, end: '«»' },
    {},
    { decisions: false },
    { undoes: true },
  ),
  changed(
    { station: { tools: null, skills: null }, end: '«»' },
    { tools: [], skills: [] },
    { tools: ['slack.post'], skills: ['quick'] },
    { undoes: true },
  ),
  changed(
    {
      station: { effort: null },
      end: '\n\n    effort = («"low"» /* the least */)',
    },
    {},
    { effort: null },
    { undoes: true },
  ),
  // What an edit added goes away again, and what somebody wrote stays, as null.
  changed(
    {
      station: { effort: null, model: null },
      end: '\n\n    effort = "low"\n«    model  = "sonnet"\n»',
    },
    {},
    { model: null },
  ),
  changed(
    {
      station: { effort: null },
      end: '\n\n    effort = «"low"» # the least',
    },
    {},
    { effort: null },
    { undoes: true },
  ),
  changed(
    {
      station: { effort: null },
      end: '\n    # the least\n    effort = «"low"»',
    },
    {},
    { effort: null },
    { undoes: true },
  ),
  changed(
    {
      station: { effort: null, model: null },
      end: '«\n\n    effort = "low"»',
    },
    { model: null },
    { effort: null, model: 'opus' },
  ),
  changed(
    // Undone, it names the resource instead of its key.
    { station: { profile: '«"big"»' } },
    {},
    { profile: 'tiny' },
  ),
  changed(
    { station: { profile: '«spotlight_harness_profile.big.key»' } },
    {},
    { profile: 'small' },
    { names: 'spotlight_harness_profile.core_small.key' },
  ),
  changed(
    { station: { profile: '«spotlight_harness_profile.big.key»' } },
    {},
    { profile: 'tiny' },
    { undoes: true },
  ),
  ...[
    '[spotlight_skill.careful.key, "quick"]',
    '[ spotlight_skill.careful.key , "quick" , ] # both',
    '["careful", "quick"]',
    list('spotlight_skill.careful.key', '"quick"'),
    '[\n      "careful"\n      , "quick"]',
  ].flatMap((skills) =>
    [
      [],
      ['careful'],
      ['quick', 'careful'],
      ['careful', 'quick', 'new'],
      ['new', 'other'],
      ['a"b', `${D}{x}`],
    ].map((to) =>
      changed(
        { station: { skills: skills.replace(/\[.*\]/su, '«$&»') } },
        {},
        { skills: to },
        to.includes('new') ? NEW_SKILL : {},
      ),
    ),
  ),
  changed(
    { station: { skills: '«[spotlight_skill.careful.key, "quick"]»' } },
    {},
    { skills: ['quick'] },
    { undoes: true },
  ),
  changed(
    { station: { skills: '«[]»' } },
    { skills: [] },
    { skills: ['new'] },
    { undoes: true, ...NEW_SKILL },
  ),
  changed(
    {
      station: {
        tools: `«["${D}{spotlight_integration.github.integration}.comment"]»`,
      },
    },
    {},
    { tools: ['github.comment', 'github.merge', 'slack.post'] },
  ),
  changed(
    { station: { tools: '«[]»' } },
    { tools: [] },
    { tools: ['github.merge'] },
  ),
  changed(
    { station: { decisions: '«true»' } },
    {},
    { decisions: false },
    { undoes: true },
  ),
  changed(
    { station: { decisions: '«false» # none' } },
    { decisions: false },
    { decisions: true },
    { undoes: true },
  ),
  changed(
    {
      station: {
        model: '«"sonnet"»',
        effort: '«"low"» # low',
        prompt: '«"Build it.\\n"»',
        skills: '«[spotlight_skill.careful.key, "quick"]»',
      },
    },
    {},
    {
      model: 'opus',
      effort: 'high',
      prompt: 'One.\nTwo.\n',
      skills: ['quick'],
    },
    { undoes: true },
  ),
  changed(
    { station: { model: '«"sonnet"»', effort: null }, end: '«»' },
    { effort: null },
    { model: 'opus', effort: 'high' },
    { undoes: true },
  ),
];

// Every comment stays, on its line.
const COMMENTED: readonly Change[] = [
  ...['harness', 'model', 'effort'].map((field) =>
    changed(
      {
        station: {
          [field]: `( # why\n      «"${String(APPLIED[field])}"» /* now */\n    )`,
        },
      },
      {},
      { [field]: 'xhigh' },
      { undoes: true },
    ),
  ),
  changed(
    { station: { prompt: '(\n# why\n«"Build it.\\n"» // now\n)' } },
    {},
    { prompt: 'One.\nTwo.\n' },
    { undoes: true },
  ),
  // One added, one taken away, one moved, and one instead of another.
  changed(
    {
      station: {
        skills:
          '[ # all\n      # first\n      spotlight_skill.careful.key, # one\n      "quick",\n«»      # end\n    ]',
      },
    },
    {},
    { skills: ['careful', 'quick', 'new', 'other'] },
    { undoes: true, ...NEW_SKILL },
  ),
  changed(
    {
      station: {
        skills:
          '[\n      # one\n      spotlight_skill.careful.key /* a */ , /* b */ // c\n«      "quick",\n»      # end\n    ]',
      },
    },
    {},
    { skills: ['careful'] },
  ),
  changed(
    {
      station: {
        skills:
          '[\n      spotlight_skill.careful.key, # one\n      "quick"«» # two\n«»    ]',
      },
    },
    {},
    { skills: ['careful', 'quick', 'other'] },
  ),
  changed(
    {
      station: {
        skills:
          '([\n«      spotlight_skill.careful.key, # one\n      # and two\n      "quick", # two\n»    ])',
      },
    },
    {},
    { skills: ['quick', 'careful'] },
    { undoes: true },
  ),
  changed(
    {
      station: {
        skills:
          '[\n      # one\n      spotlight_skill.careful.key,\n      «"quick"», # two\n    ]',
      },
    },
    {},
    { skills: ['careful', 'other'] },
    { undoes: true, moves: [['skills', '# two', '"quick"', '"other"']] },
  ),
];

// A station on one line is spread over several before anything is added to it.
const SPREAD: readonly Change[] = [
  '«station { key = "build" }»',
  '«station   {   key="build"   }»',
].map((whole) => ({
  name: JSON.stringify(whole),
  written: { whole },
  request: {
    from: { key: 'build', kind: 'work', decisions: true, memories: true },
    to: {
      key: 'build',
      kind: 'work',
      decisions: true,
      memories: true,
      model: 'opus',
    },
  },
  says: { [`${STATION}/model`]: [null, 'opus'] },
}));

const judged = (
  written: Written,
  to: {
    readonly claims: readonly string[];
    readonly mustHold?: readonly string[];
  },
  from: readonly string[] = [],
  undoes?: true,
): Change => {
  const applied = {
    claims: ['It builds.', 'It runs.'],
    passThreshold: 1,
    mustHold: from,
  };
  const wanted = { ...applied, mustHold: [], ...to };

  return {
    name: `${JSON.stringify(written)} to claims ${JSON.stringify(to)}`,
    written,
    request: {
      from: { ...APPLIED, judge: applied },
      to: { ...APPLIED, judge: wanted },
    },
    says: {
      [`${STATION}/judge/claims`]: [applied.claims, wanted.claims],
      [`${STATION}/judge/must_hold`]: [from, wanted.mustHold],
    },
    ...(undoes && { undoes }),
  };
};

const CLAIMS = '["It builds.", "It runs."]';
const JUDGES: readonly Change[] = [
  ...[
    `«${CLAIMS}»`,
    `«${CLAIMS}» # both`,
    '«[\n        "It builds.",\n        "It runs.",\n      ]»',
  ].flatMap((claims) =>
    [
      ['It builds.'],
      ['It runs.', 'It builds.'],
      ['It builds.', 'It runs.', 'Say "é" 😀'],
      [`${D}{x}\n# no`],
    ].map((to) => judged({ judge: { claims } }, { claims: to })),
  ),
  judged(
    { judge: { claims: `«${CLAIMS}»` } },
    { claims: ['It runs.'] },
    [],
    true,
  ),
  judged(
    {
      judge: {
        claims:
          '[\n        # always\n        "It builds.", # one\n        "It runs.", # two\n«»      ]',
      },
    },
    { claims: ['It builds.', 'It runs.', 'It ships.'] },
    [],
    true,
  ),
  {
    ...judged(
      {
        judge: {
          claims:
            '[\n        # always\n        "It builds.", # one\n        «"It runs."» # two\n      ]',
        },
      },
      { claims: ['It builds.', 'It runs well.'] },
    ),
    moves: [['judge.claims', '# two', '"It runs."', '"It runs well."']],
  },
  judged(
    { judge: { claims: `${CLAIMS}«»` } },
    { claims: ['It builds.', 'It runs.'], mustHold: ['It runs.'] },
    [],
    true,
  ),
  judged(
    { judge: { claims: `«${CLAIMS}» # both«»` } },
    { claims: ['a', 'b'], mustHold: ['a', 'b'] },
  ),
  judged(
    { judge: { claims: CLAIMS, must_hold: '«["It runs."]»' } },
    { claims: ['It builds.', 'It runs.'], mustHold: ['It builds.'] },
    ['It runs.'],
    true,
  ),
];

const raised = (written: Written, raise: Raise, path: string): Change => ({
  name: `${JSON.stringify(written)}, ${path} from ${raise.from} to ${raise.to}`,
  written,
  request: { raise },
  says: { [path]: [raise.from, raise.to] },
});

const RAISES: readonly Change[] = [
  ...['«5»', '«5.0» # a week', '/* a week */ «5»'].map((text) =>
    raised(
      {
        line: `search {\n    ceiling = ${text}\n    monthly_ceiling = 5\n  }\n  replay_check {\n    ceiling = 5\n  }`,
      },
      { ceiling: 'search', onStation: false, from: 5, to: 12 },
      `${LINE}/search/ceiling`,
    ),
  ),
  raised(
    {
      line: 'search {\n    ceiling = 10\n  }\n  replay_check {\n    ceiling = «10»\n  }',
    },
    { ceiling: 'replay_check', onStation: false, from: 10, to: 11 },
    `${LINE}/replay_check/ceiling`,
  ),
  raised(
    { search: 'ceiling = «2.5»' },
    { ceiling: 'search', onStation: true, from: 2.5, to: 1000 },
    `${STATION}/search/ceiling`,
  ),
  raised(
    { line: 'search {\n    ceiling = 5\n    monthly_ceiling = «100»\n  }' },
    { ceiling: 'search_month', onStation: false, from: 100, to: 250 },
    `${LINE}/search/monthly_ceiling`,
  ),
  raised(
    { line: 'search {\n    ceiling = 5 # a week«»\n\n    # no month\n  }' },
    { ceiling: 'search_month', onStation: false, from: null, to: 250 },
    `${LINE}/search/monthly_ceiling`,
  ),
];

const STYLES: readonly Style[] = [
  { crlf: false, indent: '  ', bare: false },
  { crlf: false, indent: '\t', bare: true },
  { crlf: true, indent: '    ', bare: false },
];

const histories: readonly History[] = [
  ...CHANGES,
  ...COMMENTED,
  ...SPREAD,
  ...JUDGES,
  ...RAISES,
].flatMap((change) => STYLES.map((style) => ({ style, change })));

// The parts of the file that no edit may touch, in their order.
const keptOf = ({ style, change }: History): readonly string[] => {
  const text = fileText(change.written).replace(/^ +/gm, (spaces) =>
    style.indent === '  '
      ? spaces
      : style.indent.repeat(Math.floor(spaces.length / 2)) +
        ' '.repeat(spaces.length % 2),
  );
  const whole = style.bare ? `\ufeff${text}` : `${text}\n`;

  return (style.crlf ? whole.replace(/\n/g, '\r\n') : whole).split(/[«»]/);
};

const contentOf = (history: History): string => keptOf(history).join('');

// Spotlight takes a list without items for one that is left out.
const sameEmpty = (values: readonly unknown[]): readonly unknown[] =>
  values.map((each) =>
    Array.isArray(each) && each.length === 0 ? null : each,
  );

oracleProperty({
  id: 'config-files-edited',
  law: {
    statement:
      "An edit of a customer's Terraform file changes the values it is asked to change and not one byte else: comments, blank lines, order, spaces, tabs and line ends stay. Read by Terraform, the new file says what was meant, and every other attribute and block says what it said before. A new value that a resource of the team has, in any file of the module, is written as its name. It says which comment in a list now stands at another item. The same edit again writes nothing. Undone, the file says what it said before, and is the same to the byte where the edit only added, or the old value was written as Spotlight writes it.",
    authority:
      "hcl-edit.spec.ts: 'replaces only the values it changes, keeping every other byte', 'keeps CRLF line endings in the file and in a rewritten prompt' and 'adds what the block leaves out after its last attribute'. What Terraform says is in hcl/answers.jsonl, from the reader inside Terraform 1.17.0: hcl/answers.go.txt says how.",
    limits:
      'One file that is edited, with one team, three lines and look-alikes of the station in comments, in a prompt and in other lines; two spaces, tabs or four spaces; with and without a byte order mark and a last line break. Up to four fields change at once, and never memories or description. In a file with carriage returns, one at the end of a line of a text does not count as a difference. Not held: how the new lines are laid out, and messages. A value taken away stays as an attribute that is null, unless it stands where an edit adds one: behind all others and a blank line, without a comment. An edit that would lose a comment is refused, which config-files-refused holds.',
  },
  owns: [
    'src/platform/hcl/hcl-edit.ts#editedHclBlock',
    'src/contexts/configuration/infrastructure/terraform/hcl-station-source-edits.ts#HclStationSourceEdits',
    'src/contexts/replays/infrastructure/acl/configuration-station-source.editor.ts#ConfigurationStationSourceEditor',
  ],
  histories,
  label: ({ style, change }) =>
    `${change.name}, ${JSON.stringify(style.indent)}${style.crlf ? ', CRLF' : ''}${style.bare ? ', bare' : ''}`,
  model: (history) => {
    const { says } = history.change;

    return {
      kept: keptOf(history),
      before: Object.values(says).map(([was]) => was),
      after: Object.values(says).map(([, is]) => is),
    };
  },
  driver: noting(async (history: History, observe) => {
    const { change } = history;
    const before = contentOf(history);
    const edit = async (content: string, request: Request) =>
      asked(PATH, { [PATH]: content, ...BESIDE }, request);
    const first = await edit(before, change.request);

    observe('edit', first);

    const after = 'files' in first ? (first.files[PATH] ?? before) : before;

    observe('again', await edit(after, change.request));

    if ('from' in change.request) {
      const { from, to } = change.request;

      observe('settled', await edit(after, { from: to, to }));
      observe('undone', await edit(after, { from: to, to: from }));
    }
  }),
  check: (history, observations, owed): Verdict => {
    const { style, change } = history;
    const before = contentOf(history);
    const said = (name: string) => outcomeIn(observations, name);
    const contentIn = (name: string): string => {
      const outcome = said(name);

      return outcome && 'files' in outcome ? (outcome.files[PATH] ?? '') : '';
    };
    const written = (name: string) => {
      const outcome = said(name);

      return outcome && 'files' in outcome
        ? { ...outcome, files: Object.keys(outcome.files) }
        : outcome;
    };
    const refused = (name: string): string | null => {
      const outcome = said(name);

      return outcome && 'refused' in outcome ? outcome.refused : null;
    };
    const oneFile = (moved: Change['moves'] = []) => ({
      files: [PATH],
      unchecked: [],
      drifted: [],
      cautions: [],
      left: [],
      moved,
    });
    const NOTHING = {
      files: [],
      unchecked: [],
      drifted: [],
      cautions: [],
      left: [],
      moved: [],
    };
    const inStyle = (content: string) =>
      !style.crlf || !/(?<!\r)\n/.test(content);
    const inTerraform = (values: readonly unknown[]) => ({
      values: sameEmpty(style.crlf ? values.map(withoutCarriage) : values),
    });
    const says = (content: string) => {
      const { values, ...more } = terraformAfter({
        before: { [PATH]: before, ...BESIDE },
        after: { [PATH]: content, ...BESIDE },
        asked: Object.keys(change.says).map((each) => `${PATH}/${each}`),
      });

      return { ...inTerraform(values ?? []), ...more };
    };
    const after = contentIn('edit');
    const undone = contentIn('undone');
    const saidAfter = says(after);
    const ofEdit =
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'edit',
        'it writes the one file',
        written('edit'),
        oneFile(change.moves),
      ) ??
      differs('edit', 'not one byte else', isKept(after, owed.kept), true) ??
      differs('edit', 'the line ends of the file', inStyle(after), true) ??
      differs(
        'edit',
        'it names the resource that has the value',
        change.names === undefined || after.includes(change.names),
        true,
      ) ??
      differs(
        'edit',
        'Terraform says what was meant',
        saidAfter,
        inTerraform(owed.after),
      ) ??
      differs(
        'again',
        'the same edit again writes nothing',
        refused('again'),
        'base-changed',
      ) ??
      null;

    // Nothing takes a raised ceiling back.
    if ('raise' in change.request) {
      return ofEdit ?? pass;
    }

    const saidUndone = says(undone);
    const undoing = change.undoes
      ? differs('undone', 'undone, the bytes from before', undone, before)
      : (differs(
          'undone',
          'not one byte else',
          isKept(undone, owed.kept),
          true,
        ) ??
        differs('undone', 'the line ends of the file', inStyle(undone), true) ??
        differs(
          'undone',
          'Terraform says what it said',
          saidUndone,
          inTerraform(owed.before),
        ));

    return (
      ofEdit ??
      differs(
        'settled',
        'nothing is left to do',
        written('settled'),
        NOTHING,
      ) ??
      differs(
        'undone',
        'it writes the one file',
        written('undone'),
        oneFile(
          change.moves?.map(([field, comment, was, now]) => [
            field,
            comment,
            now,
            was,
          ]),
        ),
      ) ??
      undoing ??
      pass
    );
  },
  calibrations: [
    {
      name: 'nothing is written',
      law: 'it writes the one file',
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
      name: 'the rest of the file is gone',
      law: 'not one byte else',
      history: { enumerated: 0 },
      corrupt: saying('edit', {
        files: { [PATH]: 'model = "opus"' },
        unchecked: [],
        drifted: [],
        cautions: [],
        left: [],
        moved: [],
      }),
    },
    {
      name: 'the same edit is written twice',
      law: 'the same edit again writes nothing',
      history: { enumerated: 0 },
      corrupt: saying('again', {
        files: {},
        unchecked: [],
        drifted: [],
        cautions: [],
        left: [],
        moved: [],
      }),
    },
  ],
});
