import { join } from 'node:path';

import { LEADING_SPACES, trimmedLine } from '@platform/hcl/hcl';
import { refusedIn } from '@platform/hcl/hcl.check';
import { coveredHcl } from '@platform/hcl/hcl.covered';
import { type HclNode, hclTree } from '@platform/hcl/hcl.tree';
import { itemAt } from '@shared-kernel/domain/item-at';
import { joinedAccents } from '@shared-kernel/domain/joined-accents';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Language, type Node, Parser } from '@vscode/tree-sitter-wasm';

export interface HclSpan {
  readonly start: number;
  readonly end: number;
}

export type HclLiteral =
  | string
  | number
  | boolean
  | null
  | readonly HclLiteral[];

export interface HclReference {
  readonly kind: 'reference';
  readonly type: string;
  readonly name: string;
  readonly attribute: string;
  readonly suffix: string | null;
}

export interface HclListItem {
  readonly span: HclSpan;
  readonly sourceText: string;
  readonly read: ParsedValue;
}

export type ParsedValue =
  | { readonly kind: 'literal'; readonly value: HclLiteral }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly fromModule: boolean;
    }
  | HclReference
  | { readonly kind: 'list'; readonly items: readonly HclListItem[] }
  | { readonly kind: 'computed' };

export interface ParsedAttribute {
  readonly name: string;
  readonly span: HclSpan;
  readonly value: HclSpan;
  readonly sourceText: string;
  // The value without the parentheses around it.
  readonly core: HclSpan;
  // Those inside of the value.
  readonly comments: readonly HclSpan[];
  readonly read: ParsedValue;
  readonly items: readonly HclListItem[] | null;
  readonly entries: Readonly<Record<string, ParsedValue>> | null;
}

export interface ParsedBlock {
  readonly type: string;
  readonly labels: readonly (string | null)[];
  readonly span: HclSpan;
  readonly body: ParsedBody;
}

export interface ParsedBody {
  readonly attributes: readonly ParsedAttribute[];
  readonly blocks: readonly ParsedBlock[];
  readonly opensAt: number;
  readonly closesAt: number;
  // Those that no value of its own attributes holds.
  readonly commented: boolean;
}

export class HclSyntaxError extends Error {
  constructor(
    readonly at: number,
    why = 'does not parse as HCL',
  ) {
    super(`${why}, near character ${at}`);
    this.name = 'HclSyntaxError';
  }
}

const RUNTIME = join(require.resolve('@vscode/tree-sitter-wasm'), '..');

export const HCL_GRAMMAR_WASM = join(
  __dirname,
  'grammar',
  'tree-sitter-hcl.wasm',
);

let loading: Promise<Language> | null = null;

const language = (): Promise<Language> => {
  loading ??= (async () => {
    await Parser.init({ locateFile: (file: string) => join(RUNTIME, file) });

    return Language.load(HCL_GRAMMAR_WASM);
  })().catch((error: unknown) => {
    loading = null;
    throw error;
  });

  return loading;
};

export const namedOf = (node: HclNode): HclNode[] =>
  node.children.filter((each) => each.isNamed && each.type !== 'comment');

const spanOf = (node: HclNode): HclSpan => ({
  start: node.startIndex,
  end: node.endIndex,
});

// The comments of a file in their order, so that those of a part are found without a look at the others.
class Comments {
  private readonly all: HclSpan[] = [];

  constructor(root: HclNode) {
    const left = [root];

    for (let node = left.pop(); node; node = left.pop()) {
      if (node.type === 'comment') {
        this.all.push(spanOf(node));
      }
      for (let at = node.children.length - 1; at >= 0; at -= 1) {
        left.push(node.children[at]);
      }
    }
  }

  in({ start, end }: HclSpan): readonly HclSpan[] {
    return this.all.slice(this.before(start), this.before(end));
  }

  countIn({ start, end }: HclSpan): number {
    return this.before(end) - this.before(start);
  }

  // How many begin before the place.
  private before(place: number): number {
    let low = 0;
    let high = this.all.length;

    while (low < high) {
      const middle = (low + high) >> 1;

      if (this.all[middle].start < place) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    return low;
  }
}

const partsOf = (nodes: readonly HclNode[]): readonly (HclNode | undefined)[] =>
  nodes;

export const childOf = (node: HclNode, type: string): HclNode | null =>
  node.children.find((each) => each.type === type) ?? null;

const ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  r: '\r',
  t: '\t',
  '"': '"',
  '\\': '\\',
};

const unescapedTemplate = (text: string): string =>
  text.replace(/\$\$\{/g, '${').replace(/%%\{/g, '%{');

export const unescapedQuoted = (text: string): string =>
  text.replace(
    /\$\$\{|%%\{|\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g,
    (raw: string, sequence?: string) =>
      sequence === undefined
        ? raw.slice(1)
        : sequence.length > 1
          ? String.fromCodePoint(Number.parseInt(sequence.slice(1), 16))
          : (ESCAPES[sequence] ?? raw),
  );

const literalTemplate = (
  parts: readonly HclNode[],
  unescaped: (text: string) => string,
): string | null =>
  parts.every((each) => each.type === 'template_literal')
    ? parts.map((each) => unescaped(each.text)).join('')
    : null;

const quotedTemplate = (node: HclNode): string | null =>
  literalTemplate(
    namedOf(node).filter(
      (each) =>
        each.type !== 'quoted_template_start' &&
        each.type !== 'quoted_template_end',
    ),
    unescapedQuoted,
  );

const CHARACTERS = new Intl.Segmenter();

const without = (line: string, spaces: number): string => {
  let left = spaces;

  // An accent belongs to the space before it.
  for (const { index } of CHARACTERS.segment(line)) {
    if (left === 0) {
      return line.slice(index);
    }
    left -= 1;
  }

  return '';
};

// As Terraform does it: a line of nothing but spaces doesn't count, and stays as it is.
const dedent = (lines: readonly string[]): string[] => {
  const isBlank = (line: string) => trimmedLine(line) === '';
  const common = lines.reduce(
    (least, each) =>
      isBlank(each)
        ? least
        : Math.min(least, LEADING_SPACES.exec(each)?.[0].length ?? 0),
    Infinity,
  );

  return lines.map((each) => (isBlank(each) ? each : without(each, common)));
};

const heredoc = (node: HclNode, text: string): string | null => {
  const named = namedOf(node);
  const [start, opening] = partsOf(named);
  const closing = itemAt(named, named.length - 1);

  if (
    !start ||
    !opening ||
    !closing ||
    closing === opening ||
    named
      .slice(2, -1)
      .some(
        (each) =>
          each.type !== 'template_literal' &&
          each.type !== 'heredoc_identifier',
      )
  ) {
    return null;
  }

  const after = text.indexOf('\n', opening.endIndex);
  const closingLine = text.lastIndexOf('\n', closing.startIndex - 1);

  if (after < 0 || closingLine < after) {
    return '';
  }

  const lines = text.slice(after + 1, closingLine + 1).split('\n');
  const content = lines.slice(0, -1);
  const unindented = start.text.startsWith('<<-') ? dedent(content) : content;

  return unescapedTemplate(unindented.map((each) => `${each}\n`).join(''));
};

// A list in a list is asked for as a part of each list around it.
const LITERALS = new WeakMap<
  HclNode,
  { readonly value: HclLiteral | undefined }
>();

const literalOf = (node: HclNode, text: string): HclLiteral | undefined => {
  const known = LITERALS.get(node);

  if (known) {
    return known.value;
  }

  const value = literalIn(node, text);

  LITERALS.set(node, { value });

  return value;
};

const literalIn = (node: HclNode, text: string): HclLiteral | undefined => {
  switch (node.type) {
    case 'expression':
    case 'literal_value':
    case 'collection_value':
    case 'template_expr': {
      const [only, ...rest] = partsOf(namedOf(node));

      return only && rest.length === 0 ? literalOf(only, text) : undefined;
    }
    case 'string_lit':
    case 'quoted_template':
    case 'heredoc_template': {
      const value =
        node.type === 'heredoc_template'
          ? heredoc(node, text)
          : quotedTemplate(node);

      return value === null ? undefined : joinedAccents(value);
    }
    case 'numeric_lit': {
      const number = Number(node.text);

      return Number.isFinite(number) ? number : undefined;
    }
    case 'bool_lit':
      return node.text === 'true';
    case 'null_lit':
      return null;
    case 'tuple': {
      const items = namedOf(node)
        .filter((each) => each.type === 'expression')
        .map((each) => literalOf(each, text));

      return items.every((each) => each !== undefined) ? items : undefined;
    }
    default:
      return undefined;
  }
};

const inner = (node: HclNode): HclNode => {
  const named = namedOf(node);
  const [only] = partsOf(named);

  return (node.type === 'expression' || node.type === 'template_expr') &&
    only &&
    named.length === 1
    ? inner(only)
    : node;
};

// With a ~, Terraform takes the spaces beside it away, so the text isn't the one that stands there.
const trimsSpaces = (interpolation: HclNode): boolean =>
  childOf(interpolation, 'strip_marker') !== null;

const isModulePath = (node: HclNode): boolean => {
  const named = namedOf(node);
  const [start, interpolation, rest, end] = partsOf(named);

  if (
    named.length !== 4 ||
    start?.type !== 'quoted_template_start' ||
    interpolation?.type !== 'template_interpolation' ||
    rest?.type !== 'template_literal' ||
    end?.type !== 'quoted_template_end' ||
    trimsSpaces(interpolation) ||
    !rest.text.startsWith('/')
  ) {
    return false;
  }

  const expression = childOf(interpolation, 'expression');

  return expression?.text.replace(/\s+/g, '') === 'path.module';
};

const fileOf = (node: HclNode): ParsedValue | null => {
  const called = inner(node);

  if (
    called.type !== 'function_call' ||
    childOf(called, 'identifier')?.text !== 'file'
  ) {
    return null;
  }

  const args = childOf(called, 'function_arguments');
  const named = args ? namedOf(args) : [];
  const [only] = partsOf(named);

  if (!only || named.length !== 1 || args?.text.includes('...')) {
    return null;
  }

  const argument = inner(only);

  if (argument.type === 'literal_value' || argument.type === 'string_lit') {
    const path = literalOf(argument, '');

    return typeof path === 'string'
      ? { kind: 'file', path, fromModule: false }
      : null;
  }

  if (argument.type === 'quoted_template' && isModulePath(argument)) {
    const rest = namedOf(argument)[2];

    return {
      kind: 'file',
      path: joinedAccents(unescapedQuoted(rest.text)).slice(1),
      fromModule: true,
    };
  }

  return null;
};

const traversalOf = (
  node: HclNode,
): Omit<HclReference, 'kind' | 'suffix'> | null => {
  const named = namedOf(node);
  const [root, name, attribute] = partsOf(named);
  const nameOf = (step: HclNode | undefined): string | null =>
    step?.type === 'get_attr'
      ? (childOf(step, 'identifier')?.text ?? null)
      : null;
  const type =
    root?.type === 'variable_expr'
      ? (childOf(root, 'identifier')?.text ?? null)
      : null;
  const resource = nameOf(name);
  const field = nameOf(attribute);

  return node.type === 'expression' &&
    named.length === 3 &&
    nonEmpty(type) &&
    nonEmpty(resource) &&
    nonEmpty(field)
    ? { type, name: resource, attribute: field }
    : null;
};

const referenceOf = (node: HclNode): HclReference | null => {
  const direct = traversalOf(node);

  if (direct) {
    return { kind: 'reference', ...direct, suffix: null };
  }

  const template = inner(node);

  if (template.type !== 'quoted_template') {
    return null;
  }

  const [start, interpolation, rest, end, ...more] = partsOf(namedOf(template));
  const expression = interpolation
    ? childOf(interpolation, 'expression')
    : null;
  const traversed = expression ? traversalOf(expression) : null;

  return start?.type === 'quoted_template_start' &&
    interpolation?.type === 'template_interpolation' &&
    !trimsSpaces(interpolation) &&
    rest?.type === 'template_literal' &&
    end?.type === 'quoted_template_end' &&
    more.length === 0 &&
    traversed
    ? {
        kind: 'reference',
        ...traversed,
        suffix: joinedAccents(unescapedQuoted(rest.text)),
      }
    : null;
};

function itemsOf(node: HclNode, text: string): HclListItem[] | null {
  const tuple = inner(node);
  const list =
    tuple.type === 'collection_value' ? namedOf(tuple)[0] : undefined;

  return list?.type === 'tuple'
    ? namedOf(list)
        .filter((each) => each.type === 'expression')
        .map((each) => ({
          span: spanOf(each),
          sourceText: each.text,
          read: readOf(each, text),
        }))
    : null;
}

function entriesOf(
  node: HclNode,
  text: string,
): Record<string, ParsedValue> | null {
  const object = inner(node);
  const element =
    object.type === 'collection_value' ? namedOf(object)[0] : undefined;

  if (element?.type !== 'object') {
    return null;
  }

  return Object.fromEntries(
    namedOf(element)
      .filter((each) => each.type === 'object_elem')
      .flatMap((each) => {
        const [key, value] = partsOf(
          namedOf(each).filter((part) => part.type === 'expression'),
        );
        const named = key ? inner(key) : null;
        const label =
          named?.type === 'variable_expr'
            ? joinedAccents(named.text)
            : named
              ? literalOf(named, text)
              : undefined;

        return typeof label === 'string' && value
          ? [[label, readOf(value, text)]]
          : [];
      }),
  );
}

function readOf(node: HclNode, text: string): ParsedValue {
  const file = fileOf(node);

  if (file) {
    return file;
  }

  const value = literalOf(node, text);

  if (value !== undefined) {
    return { kind: 'literal', value };
  }

  const reference = referenceOf(node);

  if (reference) {
    return reference;
  }

  const items = itemsOf(node, text);

  return items?.every(
    (each) => each.read.kind === 'literal' || each.read.kind === 'reference',
  )
    ? { kind: 'list', items }
    : { kind: 'computed' };
}

const labelOf = (node: HclNode): string | null =>
  node.type === 'identifier'
    ? node.text
    : node.type === 'string_lit'
      ? quotedTemplate(node)
      : null;

const attributeOf = (
  node: HclNode,
  comments: Comments,
  text: string,
): ParsedAttribute | null => {
  const name = childOf(node, 'identifier');
  const value = childOf(node, 'expression');

  return name && value
    ? {
        name: name.text,
        span: spanOf(node),
        value: spanOf(value),
        sourceText: value.text,
        core: spanOf(inner(value)),
        comments: comments.in(spanOf(value)),
        read: readOf(value, text),
        items: itemsOf(value, text),
        entries: entriesOf(value, text),
      }
    : null;
};

const bodyOf = (
  node: HclNode | null,
  comments: Comments,
  opensAt: number,
  closesAt: number,
  text: string,
): ParsedBody => {
  const items = node ? namedOf(node) : [];
  const attributes = items.flatMap((each) => {
    const read =
      each.type === 'attribute' ? attributeOf(each, comments, text) : null;

    return read ? [read] : [];
  });

  return {
    opensAt,
    commented:
      comments.countIn({ start: opensAt, end: closesAt }) >
      attributes.reduce((sum, each) => sum + each.comments.length, 0),
    attributes,
    blocks: items.flatMap((each) =>
      each.type === 'block' ? [blockOf(each, comments, text)] : [],
    ),
    closesAt,
  };
};

const blockOf = (
  node: HclNode,
  comments: Comments,
  text: string,
): ParsedBlock => {
  const named = namedOf(node);
  const [type] = partsOf(named);
  const labels = named
    .slice(1)
    .filter((each) => each.type === 'identifier' || each.type === 'string_lit');
  const start = childOf(node, 'block_start');
  const end = childOf(node, 'block_end');

  return {
    type: type?.text ?? '',
    labels: labels.map(labelOf),
    span: spanOf(node),
    body: bodyOf(
      childOf(node, 'body'),
      comments,
      start?.endIndex ?? node.startIndex,
      end?.startIndex ?? node.endIndex,
      text,
    ),
  };
};

const firstError = (root: Node): number => {
  let node = root;

  while (!node.isError && !node.isMissing) {
    const broken = node.children.find((each) => each?.hasError);

    if (!broken) {
      break;
    }
    node = broken;
  }

  return node.startIndex;
};

// The grammar takes ever longer for templates in templates. A file that people wrote takes a few milliseconds.
const LONGEST_PARSE_MS = 2_000;

/** Reads the syntax tree of a file that Terraform would read. */
export const readingHcl = async <T>(
  text: string,
  read: (root: HclNode) => T,
): Promise<T> => {
  const loaded = await language();
  const parser = new Parser();

  try {
    parser.setLanguage(loaded);
    const until = performance.now() + LONGEST_PARSE_MS;
    const tree = parser.parse(coveredHcl(text), null, {
      progressCallback: () => performance.now() > until,
    });

    if (!tree) {
      throw new HclSyntaxError(0, 'takes too long to read');
    }

    try {
      if (tree.rootNode.hasError) {
        throw new HclSyntaxError(firstError(tree.rootNode));
      }

      const root = hclTree(tree, text, (at) => {
        throw new HclSyntaxError(at, 'is nested too deeply');
      });
      const refused = refusedIn(root, text);

      if (refused) {
        throw new HclSyntaxError(refused.at, refused.why);
      }

      return read(root);
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
};

export const parsedHcl = (text: string): Promise<ParsedBody> =>
  readingHcl(text, (root) =>
    bodyOf(childOf(root, 'body'), new Comments(root), 0, text.length, text),
  );
