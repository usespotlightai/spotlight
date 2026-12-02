import type { ShellContentSearch } from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  type CommandSegment,
  gitCallOf,
  type MaskedCommand,
  maskedOf,
  pipelinesIn,
  SED_IN_PLACE,
  unmasked,
} from '@maintenance/domain/services/shell-commands';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

// The folder an agent's shell starts in: the run's workspace, where its repositories are checked out.
export const SHELL_STARTS_IN = '/workspace';

const IN_WORKSPACE = /^\/workspace\/./;

const NOT_A_PATH = /[*?[\]{}$`\s]|^~/;

const REGEX_SYNTAX = /[\\^$*+?()[\]{}|]/;

const SED_PRINT =
  /^(?:(?:\d+|\$|\/[^/]*\/)(?:,(?:\d+|\$|\/[^/]*\/|\+\d+))?p;?)+$/;

const BARE_REDIRECT = /^(?:\d*|&)(?:>>?|>\||<<<|<<-?|<>?)$/;

const ATTACHED_REDIRECT = /^(?:\d*|&)(?:>>?|<<<|<<-?|<)(.+)$/;

const DISCARDED = /^(?:\/dev\/null|&\d*-?)$/;

const CHANGE_FOLDERS: ReadonlySet<string> = new Set(['cd', 'pushd']);

const NEUTRAL_PROGRAMS: ReadonlySet<string> = new Set([
  'echo',
  'printf',
  'pwd',
  'true',
]);

// Programs that only pass along a part of the output before them, so the output still shows what that command found.
const FILTERS: ReadonlySet<string> = new Set([
  'awk',
  'cat',
  'column',
  'cut',
  'fold',
  'grep',
  'head',
  'jq',
  'less',
  'more',
  'nl',
  'rg',
  'sed',
  'sort',
  'tail',
  'tr',
  'uniq',
  'wc',
]);

// Programs whose output names files without their content, as a listing does.
const LISTERS: ReadonlySet<string> = new Set(['find', 'tree']);

// The ripgrep flags that list files or types instead of searching their content.
const RG_LISTINGS: ReadonlySet<string> = new Set(['--files', '--type-list']);

const FIND_ACTIONS: ReadonlySet<string> = new Set([
  '-delete',
  '-exec',
  '-execdir',
  '-fls',
  '-fprint',
  '-fprint0',
  '-fprintf',
  '-ok',
  '-okdir',
]);

const READERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['cat', new Set<string>()],
  [
    'less',
    new Set([
      '-b',
      '-h',
      '-j',
      '-k',
      '-o',
      '-p',
      '-P',
      '-t',
      '-T',
      '-x',
      '-y',
      '-z',
    ]),
  ],
  ['more', new Set(['-n'])],
  ['nl', new Set(['-b', '-d', '-f', '-h', '-i', '-l', '-n', '-s', '-v', '-w'])],
  // wc prints no content, but an agent counts a file's lines to decide how to read it, so it opens the file as a read does.
  ['wc', new Set<string>()],
  ['head', new Set(['-n', '-c', '--lines', '--bytes'])],
  [
    'tail',
    new Set([
      '-n',
      '-c',
      '--lines',
      '--bytes',
      '-s',
      '--sleep-interval',
      '--pid',
    ]),
  ],
]);

interface Searcher {
  readonly valued: ReadonlySet<string>;
  readonly patterns: ReadonlySet<string>;
  readonly patternFiles: ReadonlySet<string>;
  readonly fixed: ReadonlySet<string>;
  readonly searchesFolder: (
    flags: ReadonlySet<string>,
    paths: number,
  ) => boolean;
}

const GREP: Searcher = {
  valued: new Set([
    '-e',
    '-f',
    '-m',
    '-A',
    '-B',
    '-C',
    '-d',
    '-D',
    '--regexp',
    '--file',
    '--max-count',
    '--after-context',
    '--before-context',
    '--context',
    '--devices',
    '--directories',
    '--label',
    '--include',
    '--exclude',
    '--exclude-dir',
    '--exclude-from',
    '--binary-files',
  ]),
  patterns: new Set(['-e', '--regexp']),
  patternFiles: new Set(['-f', '--file']),
  fixed: new Set(['-F', '--fixed-strings']),
  searchesFolder: (flags, paths) =>
    paths > 0 ||
    ['-r', '-R', '--recursive', '--dereference-recursive'].some((each) =>
      flags.has(each),
    ),
};

const RIPGREP: Searcher = {
  valued: new Set([
    '-e',
    '-f',
    '-g',
    '-t',
    '-T',
    '-m',
    '-A',
    '-B',
    '-C',
    '-M',
    '-j',
    '-E',
    '-r',
    '-d',
    '--regexp',
    '--file',
    '--glob',
    '--iglob',
    '--type',
    '--type-not',
    '--type-add',
    '--max-count',
    '--after-context',
    '--before-context',
    '--context',
    '--max-columns',
    '--threads',
    '--encoding',
    '--max-depth',
    '--max-filesize',
    '--replace',
    '--sort',
    '--sortr',
    '--color',
    '--colors',
    '--pre',
    '--pre-glob',
  ]),
  patterns: new Set(['-e', '--regexp']),
  patternFiles: new Set(['-f', '--file']),
  fixed: new Set(['-F', '--fixed-strings']),
  searchesFolder: () => true,
};

const GIT_GREP: Searcher = {
  valued: new Set([
    '-e',
    '-f',
    '-A',
    '-B',
    '-C',
    '-m',
    '-O',
    '--max-depth',
    '--threads',
    '--max-count',
    '--after-context',
    '--before-context',
    '--context',
  ]),
  patterns: new Set(['-e']),
  patternFiles: new Set(['-f']),
  fixed: new Set(['-F', '--fixed-strings']),
  searchesFolder: () => true,
};

interface ShellSearch {
  readonly tool: ShellContentSearch;
  readonly pattern: string;
}

export interface ShellLookups {
  // The files the command prints, as absolute paths in the workspace.
  readonly reads: readonly string[];
  // The literal text the command searches the content of files for.
  readonly searches: readonly ShellSearch[];
  // The absolute folders that the paths in the output are relative to, when the command only reads, searches and lists files. Null when it runs anything else, because a test, a build or a status names what the agent already found.
  readonly shownFrom: readonly string[] | null;
}

interface Options {
  readonly flags: ReadonlySet<string>;
  readonly values: ReadonlyMap<string, readonly string[]>;
  readonly positionals: readonly string[];
}

const optionsOf = (
  args: readonly string[],
  valued: ReadonlySet<string>,
): Options => {
  const flags = new Set<string>();
  const values = new Map<string, string[]>();
  const positionals: string[] = [];
  const valueOf = (flag: string, value: string | undefined): void => {
    flags.add(flag);

    if (value !== undefined) {
      values.set(flag, [...(values.get(flag) ?? []), value]);
    }
  };
  let options = true;

  for (let index = 0; index < args.length; index += 1) {
    const word = args[index] ?? '';

    if (!options || word === '-' || !word.startsWith('-')) {
      positionals.push(word);
    } else if (word === '--') {
      options = false;
    } else if (word.startsWith('--')) {
      const [name = word, ...attached] = word.split('=');

      if (attached.length > 0) {
        valueOf(name, attached.join('='));
      } else if (valued.has(name)) {
        index += 1;
        valueOf(name, args[index]);
      } else {
        valueOf(name, undefined);
      }
    } else {
      for (let at = 1; at < word.length; at += 1) {
        const flag = `-${word[at]}`;

        if (valued.has(flag)) {
          const rest = word.slice(at + 1);

          if (nonEmpty(rest)) {
            valueOf(flag, rest);
          } else {
            index += 1;
            valueOf(flag, args[index]);
          }

          break;
        }

        valueOf(flag, undefined);
      }
    }
  }

  return { flags, values, positionals };
};

const normalised = (path: string): string => {
  const parts: string[] = [];

  for (const part of path.split('/')) {
    if (part === '..') {
      parts.pop();
    } else if (nonEmpty(part) && part !== '.') {
      parts.push(part);
    }
  }

  return `/${parts.join('/')}`;
};

const resolvedIn = (folder: string | null, path: string): string | null => {
  if (!nonEmpty(path) || NOT_A_PATH.test(path)) {
    return null;
  }

  if (path.startsWith('/')) {
    return normalised(path);
  }

  return folder === null ? null : normalised(`${folder}/${path}`);
};

const folderAfter = (
  words: readonly string[],
  folder: string | null,
): string | null => {
  const target = itemAt(words, 1);

  return target === undefined || target === '-'
    ? null
    : resolvedIn(folder, target);
};

const filesIn = (folder: string | null, paths: readonly string[]): string[] =>
  paths.flatMap((each) => {
    // A lone - names the standard input, not a file.
    if (each === '-') {
      return [];
    }

    const path = resolvedIn(folder, each);

    return path !== null && IN_WORKSPACE.test(path) ? [path] : [];
  });

interface Look {
  // Whether the command reads, searches or lists files, even when it names nothing a digest keeps.
  readonly informs: boolean;
  readonly reads: readonly string[];
  readonly searches: readonly ShellSearch[];
  readonly shownFrom: readonly string[];
}

const NO_LOOK: Look = {
  informs: true,
  reads: [],
  searches: [],
  shownFrom: [],
};

const here = (folder: string | null): string[] =>
  folder === null ? [] : [folder];

const printsLines = (options: Options): string[] | null => {
  const scripts = options.values.get('-e') ?? [];
  const given =
    scripts.length > 0
      ? [scripts.join(';'), ...options.positionals]
      : options.positionals;
  const script = firstOf(given);
  const files = given.slice(1);
  const quiet = ['-n', '--quiet', '--silent'].some((each) =>
    options.flags.has(each),
  );

  return quiet &&
    script !== undefined &&
    SED_PRINT.test(script.replace(/\s+/g, ''))
    ? files
    : null;
};

const readOf = (
  program: string,
  args: readonly string[],
  folder: string | null,
): Look | null => {
  if (program === 'sed') {
    if (args.some((each) => SED_IN_PLACE.test(each))) {
      return null;
    }

    const files = printsLines(
      optionsOf(args, new Set(['-e', '-f', '-l', '--expression', '--file'])),
    );

    if (files === null) {
      return null;
    }

    const reads = filesIn(folder, files);

    return {
      ...NO_LOOK,
      informs: reads.length > 0,
      reads,
      shownFrom: here(folder),
    };
  }

  const valued = READERS.get(program);

  if (valued === undefined) {
    return null;
  }

  const reads = filesIn(folder, optionsOf(args, valued).positionals);

  return {
    ...NO_LOOK,
    informs: reads.length > 0,
    reads,
    shownFrom: here(folder),
  };
};

const searchOf = (
  tool: ShellContentSearch,
  searcher: Searcher,
  args: readonly string[],
  folder: string | null,
): Look => {
  const options = optionsOf(args, searcher.valued);
  const given = [...searcher.patterns].flatMap(
    (each) => options.values.get(each) ?? [],
  );
  const [pattern, ...paths] =
    given.length > 0
      ? [firstOf(given), ...options.positionals]
      : options.positionals;
  const fixed = [...searcher.fixed].some((each) => options.flags.has(each));
  const literal =
    pattern !== undefined &&
    nonEmpty(pattern.trim()) &&
    given.length <= 1 &&
    ![...searcher.patternFiles].some((each) => options.flags.has(each)) &&
    (fixed || !REGEX_SYNTAX.test(pattern)) &&
    searcher.searchesFolder(options.flags, paths.length);

  return {
    ...NO_LOOK,
    searches: literal ? [{ tool, pattern }] : [],
    shownFrom: here(folder),
  };
};

const listingOf = (
  program: string,
  args: readonly string[],
  folder: string | null,
): Look | null => {
  if (LISTERS.has(program)) {
    return args.some((each) => FIND_ACTIONS.has(each))
      ? null
      : { ...NO_LOOK, shownFrom: here(folder) };
  }

  if (program !== 'ls') {
    return null;
  }

  const options = optionsOf(args, new Set(['-I', '-w', '--ignore', '--hide']));
  const listed = options.positionals;
  const flat = !['-R', '-d', '--recursive', '--directory'].some((each) =>
    options.flags.has(each),
  );
  const inside =
    flat && listed.length === 1 ? resolvedIn(folder, listed[0] ?? '') : null;

  return {
    ...NO_LOOK,
    shownFrom: [...here(folder), ...(inside === null ? [] : [inside])],
  };
};

const gitLookOf = (
  words: readonly string[],
  folder: string | null,
): Look | null => {
  const call = gitCallOf(words);
  const subcommand = firstOf(call.rest);
  const at = call.folder === null ? folder : resolvedIn(folder, call.folder);

  if (subcommand === 'grep') {
    return searchOf('git grep', GIT_GREP, call.rest.slice(1), at);
  }

  return subcommand === 'ls-files' ? { ...NO_LOOK, shownFrom: here(at) } : null;
};

const lookOf = (
  words: readonly string[],
  folder: string | null,
): Look | null => {
  const program = firstOf(words) ?? '';
  const args = words.slice(1);

  switch (program) {
    case 'grep':
      return searchOf('grep', GREP, args, folder);
    case 'rg':
      return args.some((each) => RG_LISTINGS.has(each))
        ? { ...NO_LOOK, shownFrom: here(folder) }
        : searchOf('rg', RIPGREP, args, folder);
    case 'git':
      return gitLookOf(words, folder);
    default:
      return readOf(program, args, folder) ?? listingOf(program, args, folder);
  }
};

interface Words {
  readonly words: readonly string[];
  readonly writes: boolean;
}

const wordsOf = (segment: CommandSegment, masked: MaskedCommand): Words => {
  const words: string[] = [];
  let writes = false;
  const redirected = (operator: string, target: string | undefined): void => {
    if (operator.includes('>') && !DISCARDED.test(target ?? '')) {
      writes = true;
    }
  };

  for (let index = 0; index < segment.words.length; index += 1) {
    const word = segment.words[index] ?? '';
    const attached = ATTACHED_REDIRECT.exec(word);

    if (BARE_REDIRECT.test(word)) {
      index += 1;
      redirected(word, segment.words[index]);
    } else if (attached) {
      redirected(word, attached[1]);
    } else {
      const shown = unmasked(word, masked);

      if (nonEmpty(shown)) {
        words.push(shown);
      }
    }
  }

  return { words, writes };
};

const filters = ({ words, writes }: Words): boolean => {
  const program = firstOf(words);

  return (
    !writes &&
    program !== undefined &&
    FILTERS.has(program) &&
    !(
      program === 'sed' &&
      words.slice(1).some((each) => SED_IN_PLACE.test(each))
    )
  );
};

// Reads the lookups of one shell command. The folder is where the shell stands when the command starts, null once the agent left for a folder it cannot tell, and it comes back where the command leaves the shell: an agent's shell keeps its folder from one command to the next.
export const shellLookupsOf = (
  command: string,
  folder: string | null,
): { readonly lookups: ShellLookups; readonly folder: string | null } => {
  const masked = maskedOf(command);
  const reads = new Set<string>();
  const searches = new Map<string, ShellSearch>();
  const shownFrom = new Set<string>();
  let at = folder;
  let looked = false;
  let other = false;

  for (const pipeline of pipelinesIn(masked.text)) {
    const words = pipeline.map((each) => wordsOf(each, masked));
    const first = firstOf(words);
    const rest = words.slice(1);
    const program = first === undefined ? undefined : firstOf(first.words);

    if (first === undefined || program === undefined) {
      continue;
    }

    if (CHANGE_FOLDERS.has(program) || program === 'popd') {
      at = program === 'popd' ? null : folderAfter(first.words, at);
      other ||= rest.length > 0;
      continue;
    }

    const look = first.writes ? null : lookOf(first.words, at);

    if (look === null) {
      other ||= !NEUTRAL_PROGRAMS.has(program) || first.writes;
    } else {
      looked ||= look.informs;
      look.reads.forEach((each) => reads.add(each));
      look.searches.forEach((each) =>
        searches.set(`${each.tool}\n${each.pattern}`, each),
      );
      look.shownFrom.forEach((each) => shownFrom.add(each));
    }

    other ||= !rest.every(filters);
  }

  return {
    lookups: {
      reads: [...reads],
      searches: [...searches.values()],
      shownFrom: looked && !other ? [...shownFrom] : null,
    },
    folder: at,
  };
};
