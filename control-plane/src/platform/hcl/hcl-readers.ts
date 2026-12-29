import { posix } from 'node:path';

import {
  childOf,
  HclSyntaxError,
  namedOf,
  readingHcl,
  unescapedQuoted,
} from '@platform/hcl/hcl.parse';
import type { HclNode } from '@platform/hcl/hcl.tree';
import { joinedAccents } from '@shared-kernel/domain/joined-accents';

export interface RepositoryPath {
  readonly path: string;
  readonly isLink: boolean;
}

interface NamedFile {
  readonly path: string;
  readonly content: string;
}

// A text in a Terraform file, or an expression, that can name a file or a folder.
interface Use {
  readonly at: number;
  readonly end: number;
  readonly as: 'file' | 'folder' | 'text';
  // From the folder of the Terraform file, or from somewhere the file does not say.
  readonly fromModule: boolean;
  // What comes last, after everything that only Terraform can work out.
  readonly tail: string;
  // The tail goes on with a name that Terraform works out.
  readonly continues: boolean;
  readonly isPath: boolean;
  // The path of a file() that stands there whole, but for the folder of a module in front.
  readonly isSpelledOut: boolean;
}

const FILE_READS = new Set([
  'file',
  'filebase64',
  'filebase64sha256',
  'filebase64sha512',
  'fileexists',
  'filemd5',
  'filesha1',
  'filesha256',
  'filesha512',
  'templatefile',
]);
const FOLDER_READ = 'fileset';

// Nobody runs it, and Terraform works nothing out in it, as it does in a template.
const isProse = ({ path, content }: NamedFile): boolean =>
  /\.(?:md|markdown|txt)$/i.test(path) && !/[$%]\{/.test(content);

const TERRAFORM = /\.(?:tf|tofu|hcl)(?:\.json)?$/;
const LOCK_FILE = '.terraform.lock.hcl';

export const isTerraform = (path: string): boolean =>
  TERRAFORM.test(path) && posix.basename(path) !== LOCK_FILE;

/** Whether the repository, or a folder of it, has Terraform files whose text Spotlight did not read; true when it cannot tell. */
export const hasUnreadTerraform = (
  repository: readonly RepositoryPath[] | null,
  files: readonly NamedFile[],
  folder = '.',
): boolean => {
  const read = new Set(files.map((each) => each.path));

  return (
    repository === null ||
    repository.some(
      (each) =>
        isTerraform(each.path) &&
        !read.has(each.path) &&
        isAt(each.path, folder),
    )
  );
};

const TEXTS = new Set(['string_lit', 'quoted_template', 'heredoc_template']);

// Of path.module and the like, which name a folder.
const pathNamed = (node: HclNode): string | null => {
  const [root, name, ...more] = namedOf(node) as readonly (
    | HclNode
    | undefined
  )[];

  return root?.type === 'variable_expr' &&
    root.text === 'path' &&
    name?.type === 'get_attr' &&
    more.length === 0
    ? (childOf(name, 'identifier')?.text ?? null)
    : null;
};

const WRAPPERS = new Set(['expression', 'literal_value', 'template_expr']);

const unwrapped = (node: HclNode): HclNode => {
  let within = node;
  let named = namedOf(within);

  while (WRAPPERS.has(within.type) && named.length === 1) {
    [within] = named;
    named = namedOf(within);
  }

  return within;
};

// Whether it goes into a folder and out again, as only a link makes a difference then.
const isDetour = (path: string): boolean => {
  const steps = path.split('/').filter((each) => each !== '');

  return steps.some(
    (each, at) => at > 0 && each === '..' && /[^.]/.test(steps[at - 1]),
  );
};

const WORKED_OUT = {
  fromModule: false,
  tail: '',
  continues: true,
  isPath: true,
  isSpelledOut: false,
} as const;

const textUse = (node: HclNode, as: Use['as']): Use => {
  const parts = namedOf(node).filter(
    ({ type }) =>
      type !== 'quoted_template_start' && type !== 'quoted_template_end',
  );
  const literals = parts.filter(({ type }) => type === 'template_literal');
  const last = parts.reduce(
    (at, each, place) => (each.type === 'template_literal' ? at : place),
    -1,
  );
  const computed = parts.filter(({ type }) => type !== 'template_literal');
  const names = computed.map((each) => {
    const expression = childOf(each, 'expression');

    return expression ? pathNamed(expression) : null;
  });

  const written = parts
    .slice(last + 1)
    .map((each) => joinedAccents(unescapedQuoted(each.text)))
    .join('');
  // Terraform takes the spaces behind a ~ away.
  const tail =
    last >= 0 && parts[last].text.endsWith('~}')
      ? written.trimStart()
      : written;
  const isBehindFolder =
    computed.length === 1 &&
    last === 0 &&
    (names[0] === 'module' || names[0] === 'root') &&
    tail.startsWith('/');

  return {
    at: node.startIndex,
    end: node.endIndex,
    as,
    fromModule: computed.length === 1 && last === 0 && names[0] === 'module',
    tail,
    isSpelledOut:
      as === 'file' &&
      (computed.length === 0 || isBehindFolder) &&
      !isDetour(tail),
    continues: last >= 0,
    isPath:
      names.some((each) => each !== null) ||
      literals.some((each) => each.text.includes('/')),
  };
};

const argumentUse = (argument: HclNode | undefined, as: Use['as']): Use[] => {
  const text = argument ? unwrapped(argument) : null;

  return text === null
    ? []
    : [
        TEXTS.has(text.type) && text.type !== 'heredoc_template'
          ? textUse(text, as)
          : {
              ...WORKED_OUT,
              at: text.startIndex,
              end: text.endIndex,
              as,
            },
      ];
};

// Those of one node, without what is in it.
const usesOf = (node: HclNode, parent: HclNode | null): Use[] => {
  if (node.type === 'function_call') {
    const name = childOf(node, 'identifier')?.text ?? '';
    const args = childOf(node, 'function_arguments');
    const [first] = args ? namedOf(args) : [];

    return FILE_READS.has(name)
      ? argumentUse(first, 'file').map((each) => ({
          ...each,
          isSpelledOut: each.isSpelledOut && name === 'file',
        }))
      : name === FOLDER_READ
        ? argumentUse(first, 'folder')
        : [];
  }
  // No path spans lines.
  if (TEXTS.has(node.type)) {
    return node.type === 'heredoc_template' ? [] : [textUse(node, 'text')];
  }

  const named =
    node.type === 'expression' && parent?.type !== 'template_interpolation'
      ? pathNamed(node)
      : null;

  // The folder itself, outside a text.
  return named === null
    ? []
    : [
        {
          at: node.startIndex,
          end: node.endIndex,
          as: 'text',
          fromModule: named === 'module',
          tail: '',
          continues: true,
          isPath: true,
          isSpelledOut: false,
        },
      ];
};

// A list instead of calls within calls, as a file can be nested as deep as it likes.
const usesIn = (root: HclNode): Use[] => {
  const uses: Use[] = [];
  const left: { readonly node: HclNode; readonly parent: HclNode | null }[] = [
    { node: root, parent: null },
  ];

  for (let next = left.pop(); next; next = left.pop()) {
    const { node, parent } = next;

    for (const each of usesOf(node, parent)) {
      uses.push(each);
    }
    for (const each of namedOf(node)) {
      left.push({ node: each, parent: node });
    }
  }

  return uses;
};

// Without the steps up that nobody can follow.
const segmentsOf = (path: string): readonly string[] =>
  posix
    .normalize(path)
    .split('/')
    .filter((each) => each !== '' && each !== '.' && each !== '..');

const endsWith = (
  path: readonly string[],
  tail: readonly string[],
  isCut: boolean,
): boolean =>
  path.length >= tail.length &&
  tail.every((each, at) => {
    const segment = path[path.length - tail.length + at];

    return isCut && at === 0 ? segment.endsWith(each) : segment === each;
  });

const isAt = (path: string, folder: string): boolean =>
  folder === '.' || path === folder || path.startsWith(`${folder}/`);

const isPathUnderOrOver = (
  one: readonly string[],
  other: readonly string[],
): boolean => endsWith(one, other, false) || endsWith(other, one, false);

const names = (use: Use, from: string, target: string): boolean => {
  if (use.fromModule) {
    const named = posix.join(posix.dirname(from), use.tail).replace(/\/$/, '');

    // Out of the repository and maybe back in, by the name of the folder it was cloned to.
    if (named.startsWith('../')) {
      return isPathUnderOrOver(segmentsOf(target), segmentsOf(named));
    }

    return use.as === 'file' ? named === target : isAt(target, named);
  }

  const tail = segmentsOf(use.tail);

  if (tail.length === 0) {
    return (
      use.as !== 'text' ||
      (use.continues
        ? use.isPath && use.tail === ''
        : /^\.{1,2}\//.test(use.tail))
    );
  }
  if (use.as === 'text' && !use.isPath) {
    return false;
  }

  const path = segmentsOf(target);
  const isCut = use.continues && !use.tail.startsWith('/');
  const folders =
    use.as === 'file'
      ? []
      : path.slice(1).map((_each, at) => path.slice(0, at + 1));

  return (
    [...(use.as === 'folder' ? [] : [path]), ...folders].some((each) =>
      endsWith(each, tail, isCut),
    ) || endsWith(tail, path, false)
  );
};

// A link is another name for a file or a folder, and only GitHub knows of which.
const goesThrough = (use: Use, from: string, link: string): boolean =>
  names(use, from, link) ||
  (use.fromModule
    ? posix.join(posix.dirname(from), use.tail).startsWith(`${link}/`)
    : use.isPath && segmentsOf(use.tail).includes(posix.basename(link)));

// Whatever folder it starts from, and also where capitals make no difference.
const isElsewhere = (use: Use, from: string, target: string): boolean =>
  use.isSpelledOut &&
  !names(
    { ...use, tail: use.tail.toLowerCase() },
    from.toLowerCase(),
    target.toLowerCase(),
  );

// More than these are not compared: the file counts as read then.
const MOST_COMPARED = 1_000_000;

const without = (
  content: string,
  spans: readonly { readonly at: number; readonly end: number }[],
): string => {
  const rest: string[] = [];
  let from = 0;

  for (const { at, end } of [...spans].sort(
    (one, other) => one.at - other.at,
  )) {
    if (at >= from) {
      rest.push(content.slice(from, at));
      from = end;
    }
  }

  return [...rest, content.slice(from)].join('\n');
};

/**
 * Whether anything besides the attribute at own may read the file: its name stands anywhere else in the files that
 * were read, even in a comment, or Terraform works out a path that can lead to it. What Spotlight cannot tell counts
 * as a reader. What does not: the name in a text that nobody runs and that no Terraform file reads, and in the path of
 * a file() that is certainly another file. Nor does Terraform outside the folder of its own file that was not read, if
 * Spotlight made the target.
 */
export const mayBeReadElsewhere = async (input: {
  readonly target: string;
  readonly isMade: boolean;
  readonly own: {
    readonly path: string;
    readonly start: number;
    readonly end: number;
  };
  readonly files: readonly NamedFile[];
  readonly repository: readonly RepositoryPath[] | null;
}): Promise<boolean> => {
  const { target, own, repository } = input;
  const name = posix.basename(target).toLowerCase();
  const isNamedIn = (content: string): boolean =>
    content.toLowerCase().includes(name);
  const files = input.files.filter((each) => isTerraform(each.path));

  if (
    hasUnreadTerraform(
      repository,
      files,
      input.isMade ? posix.dirname(own.path) : '.',
    ) ||
    files.some((each) => each.path.endsWith('.json')) ||
    input.files.some(
      (each) =>
        !isTerraform(each.path) && !isProse(each) && isNamedIn(each.content),
    )
  ) {
    return true;
  }

  const links = (repository ?? []).flatMap((each) =>
    each.isLink ? [each.path] : [],
  );
  // Those that name it. A prompt can tell an agent to read another one.
  const prose = input.files.flatMap((each) =>
    each.path !== target && isProse(each) && isNamedIn(each.content)
      ? [each.path]
      : [],
  );

  for (const { path, content } of files) {
    try {
      const uses = (await readingHcl(content, usesIn)).filter(
        (each) =>
          !(path === own.path && each.at >= own.start && each.at < own.end),
      );

      if (uses.length * (links.length + prose.length) > MOST_COMPARED) {
        return true;
      }

      const rest = without(content, [
        ...(path === own.path ? [{ at: own.start, end: own.end }] : []),
        ...uses.filter((each) => isElsewhere(each, path, target)),
      ]);

      if (
        isNamedIn(rest) ||
        uses.some(
          (each) =>
            names(each, path, target) ||
            links.some((link) => goesThrough(each, path, link)) ||
            prose.some((text) => names(each, path, text)),
        )
      ) {
        return true;
      }
    } catch (error) {
      if (error instanceof HclSyntaxError) {
        return true;
      }
      throw error;
    }
  }

  return false;
};
