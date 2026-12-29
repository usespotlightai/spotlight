// Spotlight reads a customer's Terraform with a reader of its own. It has to say what Terraform's says.
//
//   prompt = "Say $${name}"      // → Say ${name}
//   prompt = <<-EOT              // → without the spaces that all its lines begin with
//   prompt = var.prompt          // → worked out by Terraform, so not read
import {
  HclSyntaxError,
  type ParsedBody,
  type ParsedValue,
  parsedHcl,
} from '@platform/hcl/hcl.parse';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { parsedAs } from '../support/body';
import { noting, saying, seen, sequences } from './histories';
import {
  type TerraformBody,
  type TerraformRead,
  terraformReads,
} from './terraform-answers';

type Read =
  | { readonly literal: unknown }
  | { readonly reference: readonly string[] }
  | { readonly file: string }
  | { readonly items: readonly Read[] }
  | 'worked out';

interface History {
  readonly text: string;
}

const D = '$';

const REFUSED_VALUES: readonly string[] = [
  '"\\q"',
  `"${D}{x"`,
  '007 1',
  '["a" "b"]',
  '"\\u12"',
  '"\\x41"',
  '[',
  '{ a = }',
  '1 +',
  '<<EOT\nx',
  '<<EOT\nx EOT',
  'file("p"',
];

const VALUES: readonly string[] = [
  ...REFUSED_VALUES,
  '"x"',
  '""',
  '"a\\nb"',
  '"a\\r\\tb"',
  '"\\u00e9"',
  '"\\u00E9 \\U0001F600"',
  '"\\U0010FFFF"',
  '"\\\\U00110000"',
  '"\\U00110000"',
  '"\\UFFFFFFFF"',
  '"\\ud83d"',
  '"\\ud83d\\ude00"',
  `"${D}{x}\\U00110000"`,
  `"${D}{upper("\\udfff")}"`,
  '<<EOT\n\\U00110000\nEOT',
  '"a\\\\nb"',
  '"say \\"hi\\""',
  '"é😀"',
  '"\u00a0x"',
  `"${D}${D}{x}"`,
  `"a ${D}${D}{x} %%{y} ${D} ${D}${D} % %% b"`,
  `"${D}x"`,
  '"100%"',
  '"# no comment"',
  '"// no comment"',
  '"/* no comment */"',
  `"${D}{x}"`,
  `"a${D}{x}b"`,
  `"${D}{x.y.z}"`,
  `"${D}{x.y.z}.k"`,
  `"${D}{ x.y.z }.k"`,
  // Terraform takes the spaces away on the side of a ~.
  `"${D}{x.y.z ~} .k"`,
  `"${D}{x.y.z ~}.k"`,
  `"${D}{~ x.y.z}.k "`,
  `["${D}{x.y.z~} .k", "a"]`,
  `file("${D}{path.module ~} /p")`,
  `file("${D}{path.module ~}/p")`,
  `"${D}{x.y.z}.${D}{x.y.z}"`,
  `"k.${D}{x.y.z}"`,
  `"${D}{x.y.z} .k "`,
  `" ${D}{x.y.z}"`,
  `"${D}{x.y.z} "`,
  `"  ${D}{upper(" a ")}  "`,
  '" a b "',
  '["a ", " b"]',
  'file(" p ")',
  `file("${D}{path.module}/p ")`,
  `<<EOT\n${D}{upper(" }' ")}\nEOT`,
  `"${D}{x.y}.k"`,
  '"%{ if x }a%{ endif }"',
  'x.y.z',
  'x.y',
  'x.y.z.w',
  'x.y[0].z',
  'x["y"].z',
  'x.y.*.z',
  '(x.y.z)',
  '("x")',
  '1',
  '1.0',
  '1.50',
  '"e\u0301"',
  '"\u2028a\u0085"',
  '"\u00a0\u3000"',
  '"e\\u0301"',
  '["e\u0301", "\u00e9"]',
  '{ e\u0301 = "e\u0301" }',
  '{ "e\u0301" = 1 }',
  'file("e\u0301")',
  `file("${D}{path.module}/e\u0301")`,
  `"${D}{x.y.z}.e\u0301"`,
  '<<EOT\ne\u0301\nEOT',
  '<<-EOT\n  a\n  \u0301b\nEOT',
  '<<-EOT\n  \u0301a\n    b\nEOT',
  '<<-EOT\n\u00a0\u3000a\n \u2028\n  b\nEOT',
  '<<-EOT\n\ufeff a\n  b\nEOT',
  '<<-EOT\n\u0085 a\n  b\nEOT',
  '<<EOT\na\n\u0085EOT',
  '<<EOT\na\n\ufeffEOT\nEOT',
  `<<-EOT\n  a\n ${D} b\n   ${D}\nEOT`,
  '1e3',
  '1E3',
  '1.5e3',
  '1e+3',
  '25e-1',
  '-1e3',
  '1.e3',
  '1.2.3e4',
  '1e3.5',
  '1e',
  '1e3e4',
  '1e3 + 1',
  '[1e3, a1e3, x.e3, 2e2]',
  'x[1e0]',
  '"1e3"',
  `"${D}{1e3 + 1}"`,
  `"${D}${D}${D}{x}"`,
  `"${D}${D}${D}${D}{x}"`,
  `"${D}${D}${D}{"`,
  `"${D}${D}{"`,
  `"${D}${D}${D}${D}${D}{x"`,
  '"%%%{ if x }"',
  '"%%%{"',
  `"${D}%{ if x }a%{ endif }"`,
  `"%${D}{x}"`,
  `"%%${D}{x}"`,
  '"\\u0024\\u0024{x}"',
  '"\\u0025{x}"',
  `"\\u0024{x} ${D}${D}{y}"`,
  '"\\u0024\\u007bx}"',
  `<<EOT\n${D}${D}${D}{x} %%%{ y } ${D}%%{\nEOT`,
  `<<EOT\n%${D}{x} a\nEOT`,
  `file("a${D}${D}${D}{b}")`,
  `file("${D}{path.module}/a${D}${D}${D}{b")`,
  `"${D}{x.y.z}${D}${D}${D}{k"`,
  '0.1',
  '-1',
  '1 + 1',
  'true',
  'false',
  'null',
  '!true',
  'True',
  'x ? 1 : 2',
  '"a" == "b"',
  '[for a in b : a]',
  '{ for a in b : a => a }',
  'upper("a")',
  '[]',
  '["a"]',
  '["a",]',
  '["a", "b"]',
  '[\n  "a",\n  "b"\n]',
  '[\n  "a", # one\n  /* two */ "b",\n]',
  '[1, "a", true, null, []]',
  '[["a"], ["b"]]',
  '[x.y.z]',
  `[x.y.z, "${D}{x.y.z}.k", "k"]`,
  '[x.y.z, var.k]',
  '["a", file("p")]',
  '{}',
  '{ a = "b" }',
  '{ a : "b" }',
  '{ "a" = "b", c = d.e.f }',
  '{\n  a = "b"\n  c = ["d"]\n  e = { f = "g" }\n}',
  'file("p")',
  '(file("p"))',
  'file ("p")',
  'file(x)',
  'file("p", "q")',
  'file(["p"]...)',
  `file("${D}{path.module}/p")`,
  `file("${D}{ path.module }/p")`,
  `file("${D}{path.module}/../p")`,
  `file("${D}{path.module}/a\\"b")`,
  `file("${D}{path.module}/${D}${D}{b}")`,
  `file("${D}{path.module}/a${D}{b}")`,
  `file("${D}{path.root}/p")`,
  `file("${D}{path.module}p")`,
  'templatefile("p", {})',
  `trimspace(file("${D}{path.module}/p"))`,
  '<<EOT\nhi\nEOT',
  '<<EOT\nEOT',
  '<<EOT\n\nEOT',
  '<<EOT\na\\nb "q" \\u00e9\nEOT',
  `<<EOT\n${D}${D}{x} %%{y} ${D} % ${D}${D} %%\nEOT`,
  `<<EOT\na ${D}{x} b\nEOT`,
  '<<EOT\na\n EOT',
  '<<EOT\nEOTX\nx EOT\nEOT',
  '<<E-T\nx\nE-T',
  '<<EOT\né😀\nEOT',
  '<<EOT\n# no comment\nEOT',
  '<<-EOT\n    a\n      b\n    c\n  EOT',
  '<<-EOT\n\ta\n\t\tb\nEOT',
  '"x" /* c */',
  '"x" // c',
  '/* c */ "x"',
];

const FILES: readonly string[] = [
  '',
  '\n',
  '# c',
  '// c\na=1',
  '/* a\n*/a=1',
  '\ufeffa = 1\n',
  'a=1',
  '\ta=1\n',
  'a = 1 # c\r\nb = 2\r\n',
  '# é\na = "x"\n# 😀\nb = "y"\n',
  'é = 1\n',
  'a-b = 1\n',
  'a = 1 // \u2028 b = 2\n',
  'a = 1 /* x\n y */\n',
  '/* a /* b */ a = 1',
  'q{}',
  'q { a=1 }\n',
  'q { a=1 } # c\n',
  'q { /* c */ a = 1 }',
  'q { a = 1 /* c */ }',
  'q /* c */ {}',
  'q { # c\n a = 1\n}',
  'q {\n# c\n}',
  'q {\n  a = 1\n  r {\n    a = 2\n  }\n  a2 = 3\n}\nq {\n}\n',
  'q "a" b {}',
  'q "a""b" {}',
  'q "a\\"b" {}',
  `q "${D}${D}{x}" {}`,
  'q "e\u0301" {}',
  'q "\u2028a " {}',
  'q "\n" {}',
  'q "a\r\nb" {}',
  'e\u0301 = 1',
  `q "${D}${D}${D}{x}" {}`,
  'q "%%%{" {}',
  `q "${D}${D}${D}{{" {}`,
  'q "é😀" {\n  a = "b"\n}',
  'resource "a" "b" {\n  for_each = x\n  dynamic "s" {\n    for_each = y\n    content {\n      a = s.value\n    }\n  }\n}\n',
  'q { q=1 }\nq=2\n',
  '1a = 1',
  '"a" = 1',
  'a.b = 1',
  'a = 1;',
  'a: 1',
  'q { a=1, b=2 }',
  'q {',
  '}',
  'q {}}',
  'a = [',
  'a = 1\u0000',
  'a = 1 /* unclosed',
  // Where lines end.
  'a=1 b=2',
  'a=1 /* c */ b=2',
  'a=1 /* c\n */ b=2',
  'a = 1\nq {} b = 2',
  'q {} r {}',
  'q {} # c\nr {}',
  'q { a=1 b=2 }',
  'q { a=1\n}',
  'q { a=1 # c\n}',
  'q {\na=1 }',
  'q { # c\na=1 }',
  'q { r {} }',
  'q {\n  r {} }',
  'q {\n  r {}\n}',
  'q { }',
  'q { # c\n}',
  'q { /* c\n */ }',
  'q { /* c\n */ a = 1 }',
  'q\n{}',
  'q /* c\n */ {}',
  'q "a"\n{}',
  `q "a${D}{x}" {}`,
  'a =\n1',
  'a\n= 1',
  'a = # c\n1',
  'a = /* c\n */ 1',
  'a = 1 +\n2',
  'a = 1\n+ 2',
  'a = (1 +\n2)',
  'a = (\n# c\n1\n)',
  'a = x ?\n1 : 2',
  'a = upper(\n"a"\n)',
  'a = x[\n0\n]',
  'a = x\n.y',
  'a = [\n1\n,\n2\n]',
  'a = [[\n1\n]]',
  'a = { b = 1 c = 2 }',
  'a = { b = 1, c = 2 }',
  'a = { b = 1 /* c */ c = 2 }',
  'a = {\n  b = 1\n\n  c = 2, # c\n  d = 3\n}',
  'a = {\n  b\n  = 1\n}',
  'a = {\n  b =\n  1\n}',
  'a = {\n  b = 1 +\n  2\n}',
  'a = {\n  b = (1 +\n  2)\n}',
  'a = { for b in c :\n  b => b }',
  'a = [for b in c :\n  b\n  if b]',
  'a = "b\nc"',
  'a = "\n"',
  'a = "b\r\n"',
  `a = "${D}{\nx\n}"`,
  `a = "${D}{"b\nc"}"`,
  `a = "${D}{}"`,
  `a = "b${D}{ }c"`,
  `a = <<EOT\n${D}{}\nEOT\n`,
  `a = <<EOT\n${D}{\nx\n}\nEOT\n`,
  'a = <<EOT \nb\nEOT\n',
  'a = <<EOT b\nb\nEOT\n',
  'a = <<EOT # c\nb\nEOT\n',
  'a = <<EOT\nb\nEOT\nb = 1\n',
  'a = [<<EOT\nb\nEOT\n, "c"]\n',
  'a = 1\rb = 2',
  'a = 1\r',
  '\ra = 1',
  'a = 1 # c\rb = 2',
  'a = "b\rc"',
  // An attribute twice.
  'a=1\na=2',
  'q {\na=1\na=2\n}',
  'a=1\nq {\na=2\n}\nq {\na=3\n}',
  'a = { b = 1, b = 2 }',
  'a = { b = 1 /* , */ c = 2 }',
  'a = { b = 1 # ,\n c = 2 }',
  'q "%{ if x }a%{ endif }" {}',
  'q "%%{x}" {}',
  'a = 1 // c\r\nb = 2 /* c\r */\r\n',
  'a = 1\r\r\n',
  'a = "b" "c"',
];

const BLANK_LINE = 'a = <<-EOT\n  a\n\n  b\nEOT\n';

const around = (value: string): readonly string[] => [
  `a = ${value}\n`,
  `q "x" {\n\ta = ${value}\n  b = 1 # c\n}\n`,
  `# é😀\r\nq {\r\n  a = ${value.replace(/\n/g, '\r\n')}\r\n}\r\n`,
];

const PIECES = [D, '%', '{', '}', '\\\\', '\\"', '\\n', ' ', 'a', '😀'];

// An empty ${} is refused.
const quoted = sequences(PIECES, 3)
  .map((pieces) => pieces.join(''))
  .filter((text) => text !== `${D}{}`)
  .map((text) => `a = "${text}"\n`);

const heredocs = ['<<', '<<-'].flatMap((opening) =>
  sequences(['', '  a', ' b', '\tc', '    ', ' '], 3).flatMap((lines) =>
    ['', '  '].map(
      (indent) =>
        `a = ${opening}EOT\n${lines.map((each) => `${each}\n`).join('')}${indent}EOT\n`,
    ),
  ),
);

const histories: readonly History[] = [
  ...new Set([
    ...VALUES.flatMap(around),
    ...FILES,
    BLANK_LINE,
    ...quoted,
    ...heredocs,
  ]),
].map((text) => ({ text }));

const readOf = (value: ParsedValue): Read => {
  switch (value.kind) {
    case 'literal':
      return { literal: value.value };
    case 'reference':
      return {
        reference: [
          value.type,
          value.name,
          value.attribute,
          ...(value.suffix === null ? [] : [value.suffix]),
        ],
      };
    case 'file':
      return { file: `${value.fromModule ? '<module>/' : ''}${value.path}` };
    case 'list':
      return { items: value.items.map((each) => readOf(each.read)) };
    case 'computed':
      return 'worked out';
  }
};

interface Seen {
  readonly attributes: readonly {
    readonly name: string;
    readonly place: readonly [number, number];
    readonly read: Read;
    readonly items: readonly Read[] | null;
    readonly entries: Readonly<Record<string, Read>> | null;
  }[];
  readonly blocks: readonly {
    readonly head: readonly (string | null)[];
    readonly place: readonly [number, number];
    readonly body: Seen;
  }[];
}

const seenIn = (body: ParsedBody): Seen => ({
  attributes: body.attributes.map((each) => ({
    name: each.name,
    place: [each.value.start, each.value.end],
    read: readOf(each.read),
    items: each.items?.map((item) => readOf(item.read)) ?? null,
    entries:
      each.entries &&
      Object.fromEntries(
        Object.entries(each.entries).map(([key, value]) => [
          key,
          readOf(value),
        ]),
      ),
  })),
  blocks: body.blocks.map((each) => ({
    head: [each.type, ...each.labels],
    place: [each.span.start, each.span.end],
    body: seenIn(each.body),
  })),
});

const is = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

// What Terraform writes out in full, and what it names, Spotlight has to say; of all else it may say nothing.
const agrees = (read: Read, owed: TerraformRead): boolean => {
  if (owed.literal) {
    return is(read, { literal: owed.value });
  }
  if (owed.reference) {
    return is(read, { reference: owed.reference });
  }
  if (owed.file?.replace(/^<module>\//, '').includes('<module>') === false) {
    return is(read, { file: owed.file });
  }
  if (read === 'worked out') {
    return true;
  }
  if ('items' in read) {
    return (
      read.items.length === owed.items?.length &&
      read.items.every((each, at) => agrees(each, owed.items?.[at] ?? {}))
    );
  }

  return 'literal' in read && 'value' in owed && is(read.literal, owed.value);
};

// A text with a ~ counts as something that Terraform works out, whatever it names.
const owedFor = (text: string): TerraformBody | null => {
  const owed = terraformReads(text);

  return text.includes('~')
    ? parsedAs<TerraformBody | null>(
        JSON.stringify(owed, (key, value: unknown) =>
          key === 'reference' || key === 'file' ? undefined : value,
        ),
      )
    : owed;
};

const misreadIn = (
  body: Seen,
  owed: TerraformBody,
  within = '',
): readonly string[] => [
  ...(is(
    [
      body.attributes.map((each) => [each.name, each.place]),
      body.blocks.map((each) => [each.head, each.place]),
    ],
    [
      owed.attributes.map((each) => [each.name, [each.start, each.end]]),
      owed.blocks.map((each) => [
        [each.type, ...each.labels],
        [each.start, each.end],
      ]),
    ],
  )
    ? []
    : [`${within}its parts`]),
  ...body.attributes.flatMap(({ name, read, items, entries }, at) => {
    const says = owed.attributes[at]?.read ?? {};
    const isListRight =
      says.items === undefined ||
      (items?.length === says.items.length &&
        items.every((each, place) => agrees(each, says.items?.[place] ?? {})));
    const isObjectRight =
      says.entries === undefined
        ? entries === null || Object.keys(entries).length === 0
        : is(
            Object.keys(entries ?? {}).sort(),
            Object.keys(says.entries).sort(),
          ) &&
          Object.entries(entries ?? {}).every(([key, each]) =>
            agrees(each, says.entries?.[key] ?? {}),
          );

    return agrees(read, says) && isListRight && isObjectRight
      ? []
      : [`${within}${name}`];
  }),
  ...body.blocks.flatMap((each, at) =>
    owed.blocks
      .slice(at, at + 1)
      .flatMap((inner) =>
        misreadIn(each.body, inner.body, `${within}${each.head[0]}.`),
      ),
  ),
];

oracleProperty({
  id: 'config-files-read',
  law: {
    statement:
      'Spotlight finds in a Terraform file what Terraform finds: the same attributes and blocks at the same places, and the same value for each text, number, switch and list written out in full. It follows a name such as spotlight_skill.x.key and file() of a path that is written out, unless a ~ in the text takes spaces away. For everything else it says that Terraform works it out, or the same value. A file that Terraform refuses is refused.',
    authority:
      "The answers in hcl/answers.jsonl come from the reader inside Terraform 1.17.0: hcl/answers.go.txt says how. hcl-edit.spec.ts: 'reads literals, heredocs, file() calls and references, and leaves other expressions computed'.",
    limits:
      // oxlint-disable-next-line no-template-curly-in-string -- what a customer may write
      'Files with one or two attributes and at most two levels of blocks; quoted texts of up to three pieces and heredocs of up to three lines from a small set. Not held: that the comments of a file are noticed, where a block opens and closes inside, and the source text of a list item. Left out are the texts that Spotlight reads wrongly today, all known faults. It takes ${1} for something that Terraform works out. It takes a heredoc whose line begins with its own marker and goes on with a reference, such as EOT${x.y.z}, for plain text. It takes [for a inb: a] for [for a in b: a].',
  },
  owns: [
    'src/platform/hcl/hcl.parse.ts#parsedHcl',
    'src/platform/hcl/hcl.parse.ts#HclSyntaxError',
  ],
  histories,
  label: ({ text }) => JSON.stringify(text),
  model: ({ text }) => owedFor(text),
  driver: noting(async ({ text }: History, observe) => {
    try {
      observe('read', seenIn(await parsedHcl(text)));
    } catch (error) {
      if (!(error instanceof HclSyntaxError)) {
        throw error;
      }
      observe('read', null);
    }
  }),
  check: (_history, observations, owed): Verdict => {
    const error = seen(observations, 'error');
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the driver observed it
    const read = seen(observations, 'read') as Seen | null | undefined;
    const wrong =
      read && owed
        ? misreadIn(read, owed)
        : (read === null) === (owed === null)
          ? []
          : ['refused'];

    return (
      differs('error', 'no errors', error, null) ??
      differs('read', 'as Terraform reads it', wrong, []) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: REFUSED_VALUES.length * 3 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the file is refused',
      law: 'as Terraform reads it',
      history: { enumerated: REFUSED_VALUES.length * 3 },
      corrupt: saying('read', null),
    },
  ],
});
