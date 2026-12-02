import {
  DIGEST_LIMITS,
  type EarlyRead,
  type EarlyReadKind,
  type EarlyReads,
  earlyReadKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  commandIn,
  gitCallOf,
  maskedOf,
  SED_IN_PLACE,
  segmentsIn,
  unmasked,
  unquoted,
} from '@maintenance/domain/services/shell-commands';
import {
  type ShellLookups,
  shellLookupsOf,
  SHELL_STARTS_IN,
} from '@maintenance/domain/services/shell-lookups';
import { isGuidance } from '@maintenance/domain/services/team-guidance';
import {
  cut,
  isKnownCost,
  isTime,
  latestBySession,
  SHELL_KIND,
  toolOf,
} from '@maintenance/domain/services/trail-calls';
import {
  addedCosts,
  type SpentCost,
  type TrailAttempt,
  type TrailCall,
  type TrailSpend,
} from '@maintenance/domain/value-objects/run-trail';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const READ_KIND = 'read';

const SEARCH_KIND = 'search';

const CHANGE_KINDS: ReadonlySet<string> = new Set(['edit', 'delete', 'move']);

const REDIRECT = /(?:(?<![=<>&-])\d*|(?<=^|\s)&)>>?\s*(?!&)([^\s;&|<>]+)/g;

const WORKSPACE_ROOT = /^\/workspace(?:\/|$)/;

const OUTSIDE_WORKSPACE = /^(?:~|\$|\.\.(?:\/|$))/;

const ELSEWHERE = /^(?:\/|~|\$)/;

const WORKSPACE_FOLDER = String.raw`/workspace/(?:task-[^/\s]+/)?`;

const SANDBOX_WORKSPACE = new RegExp(`^${WORKSPACE_FOLDER}`);

const WORKSPACE_IN_TEXT = new RegExp(WORKSPACE_FOLDER, 'g');

const CURRENT_FOLDER = /^(?:\.\/)+/;

const CURRENT_FOLDER_IN_TEXT = /(?<![\w./-])(?:\.\/)+/g;

const PATH_FIELDS = ['file_path', 'filePath', 'path', 'notebook_path'];

const QUERY_FIELDS = ['pattern', 'query', 'regex', 'q'];

const PERL_IN_PLACE = /^-[0-9a-hj-ln-zA-HJ-LN-Z]*i/;

const SCRIPT_FLAGS: ReadonlySet<string> = new Set([
  '-e',
  '-f',
  '--expression',
  '--file',
]);

const SCRIPT_OPTION = /^--(?:expression|file)=/;

const CHANGE_FOLDER = 'cd';

const CHMOD_MODE =
  /^(?:[ugoa]*[-+=][rwxXst]*(?:,[ugoa]*[-+=][rwxXst]*)*|[0-7]{3,4})$/;

const GIT_CHANGES: ReadonlySet<string> = new Set([
  'am',
  'apply',
  'cherry-pick',
  'commit',
  'merge',
  'mv',
  'pull',
  'rebase',
  'restore',
  'revert',
  'rm',
]);

type ChangedFiles = (args: readonly string[]) => readonly string[];

const everyArgument: ChangedFiles = (args) => args;

const lastArgument: ChangedFiles = (args) => args.slice(-1);

const CHANGING_PROGRAMS: ReadonlyMap<
  string,
  { readonly valued: ReadonlySet<string>; readonly files: ChangedFiles }
> = new Map([
  ['rm', { valued: new Set<string>(), files: everyArgument }],
  ['mv', { valued: new Set(['-S', '--suffix']), files: everyArgument }],
  ['touch', { valued: new Set(['-d', '-r', '-t']), files: everyArgument }],
  ['tee', { valued: new Set<string>(), files: everyArgument }],
  ['truncate', { valued: new Set(['-s', '-r']), files: everyArgument }],
  ['cp', { valued: new Set(['-S', '--suffix']), files: lastArgument }],
  ['ln', { valued: new Set(['-S', '--suffix']), files: lastArgument }],
]);

const PATCHING_PROGRAMS: ReadonlySet<string> = new Set([
  'patch',
  'apply_patch',
]);

const IN_PLACE_EDITORS: ReadonlyMap<string, RegExp> = new Map([
  ['sed', SED_IN_PLACE],
  ['perl', PERL_IN_PLACE],
]);

const inWorkspace = (raw: string): boolean => {
  const path = unquoted(raw.trim());

  if (!nonEmpty(path) || OUTSIDE_WORKSPACE.test(path)) {
    return false;
  }

  return !path.startsWith('/') || WORKSPACE_ROOT.test(path);
};

const argumentsOf = (
  words: readonly string[],
  valued: ReadonlySet<string>,
): string[] => {
  const args: string[] = [];
  let options = true;

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? '';

    if (options && word === '--') {
      options = false;
    } else if (options && valued.has(word)) {
      index += 1;
    } else if (!options || !word.startsWith('-') || word === '-') {
      args.push(word);
    }
  }

  return args.filter(nonEmpty);
};

const chmodFilesOf = (words: readonly string[]): string[] => {
  if (words.some((each) => each.startsWith('--reference'))) {
    return argumentsOf(words, new Set(['--reference']));
  }

  const mode = words.findIndex(
    (each) => CHMOD_MODE.test(each) || !each.startsWith('-'),
  );

  return mode === -1
    ? []
    : argumentsOf(words.slice(mode + 1), new Set(['--reference']));
};

const changesInGit = (
  words: readonly string[],
  inside: (path: string) => boolean,
): boolean => {
  const { folder, rest } = gitCallOf(words);
  const subcommand = firstOf(rest);
  const after = rest.slice(1);

  if (subcommand === undefined || !inside(folder ?? '.')) {
    return false;
  }

  switch (subcommand) {
    case 'reset':
      return after.includes('--hard');
    case 'checkout':
      return after.includes('--');
    default:
      return GIT_CHANGES.has(subcommand);
  }
};

const editsInPlace = (
  args: readonly string[],
  inPlace: RegExp,
  inside: (path: string) => boolean,
): boolean => {
  if (!args.some((each) => inPlace.test(each))) {
    return false;
  }

  const scripted = args.some(
    (each) => SCRIPT_FLAGS.has(each) || SCRIPT_OPTION.test(each),
  );
  const files = argumentsOf(args, SCRIPT_FLAGS).slice(scripted ? 0 : 1);

  return files.some(inside);
};

const changesInSegment = (
  words: readonly string[],
  inside: (path: string) => boolean,
): boolean => {
  const program = firstOf(words);

  if (program === undefined) {
    return false;
  }

  if (program === 'git') {
    return changesInGit(words, inside);
  }

  if (PATCHING_PROGRAMS.has(program)) {
    return inside('.');
  }

  const inPlace = IN_PLACE_EDITORS.get(program);

  if (inPlace) {
    return editsInPlace(words.slice(1), inPlace, inside);
  }

  if (program === 'chmod') {
    return chmodFilesOf(words.slice(1)).some(inside);
  }

  const changing = CHANGING_PROGRAMS.get(program);

  return (
    changing !== undefined &&
    changing.files(argumentsOf(words.slice(1), changing.valued)).some(inside)
  );
};

const awayAfter = (words: readonly string[], away: boolean): boolean => {
  const folder = unquoted(itemAt(words, 1) ?? '~');

  return ELSEWHERE.test(folder) || OUTSIDE_WORKSPACE.test(folder)
    ? !inWorkspace(folder)
    : away;
};

const changesInShell = (input: string | null): boolean => {
  const command = commandIn(input);

  if (command === null) {
    return false;
  }

  const masked = maskedOf(command);
  let away = false;

  for (const segment of segmentsIn(masked.text)) {
    const words = segment.words.map((each) => unmasked(each, masked));

    if (firstOf(words) === CHANGE_FOLDER) {
      away = awayAfter(words, away);
      continue;
    }

    const outside = away;
    const inside = (raw: string): boolean =>
      inWorkspace(raw) && !(outside && !ELSEWHERE.test(unquoted(raw.trim())));
    const redirects = [...segment.text.matchAll(REDIRECT)].map((each) =>
      unmasked(each[1], masked),
    );

    if (redirects.some(inside) || changesInSegment(words, inside)) {
      return true;
    }
  }

  return false;
};

export const changesFiles = (call: TrailCall): boolean =>
  !call.failed &&
  ((call.kind !== null &&
    CHANGE_KINDS.has(call.kind) &&
    (call.paths.length === 0 || call.paths.some(inWorkspace))) ||
    (call.kind === SHELL_KIND && changesInShell(call.input)));

export const pathsShownIn = (text: string): string =>
  text.replace(WORKSPACE_IN_TEXT, '').replace(CURRENT_FOLDER_IN_TEXT, '');

export const readTargetOf = (path: string): string | null => {
  const target = path
    .trim()
    .replace(CURRENT_FOLDER, '')
    .replace(SANDBOX_WORKSPACE, '');

  return nonEmpty(target) ? cut(target, DIGEST_LIMITS.readTarget) : null;
};

const steadied = (text: string): string | null => {
  const query = text.trim().replace(/\s+/g, ' ');

  return nonEmpty(query) ? cut(query, DIGEST_LIMITS.readTarget) : null;
};

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fieldsOf = (input: string | null): Record<string, unknown> => {
  if (!nonEmpty(input)) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(input);

    return isFields(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const textIn = (
  fields: Record<string, unknown>,
  names: readonly string[],
): string | null => {
  for (const name of names) {
    const value = fields[name];

    if (typeof value === 'string' && nonEmpty(value.trim())) {
      return value;
    }
  }

  return null;
};

const readTargetsOf = (call: TrailCall): readonly string[] => {
  const named = textIn(fieldsOf(call.input), PATH_FIELDS);
  const paths =
    call.paths.length > 0 ? call.paths : named === null ? [] : [named];

  return [
    ...new Set(
      paths.flatMap((each) => {
        const target = readTargetOf(each);

        return target === null ? [] : [target];
      }),
    ),
  ];
};

// What a call looked up: a file it read, or text it searched the content of files for.
export interface Lookup {
  readonly kind: EarlyReadKind;
  readonly tool: string;
  readonly target: string;
}

export interface LookedUpCall {
  readonly call: TrailCall;
  // The reads and searches the digests count, without the reads of team guidance, which agents must read first.
  readonly lookups: readonly Lookup[];
  // Every file the call read, team guidance too.
  readonly reads: readonly string[];
  // For a shell call, the folders, as read targets, that the paths in its output are relative to; null when it runs more than reads, searches and listings. Empty for any other call.
  readonly shownFrom: readonly string[] | null;
}

const toolLookupsOf = (call: TrailCall): LookedUpCall => {
  if (call.failed || (call.kind !== READ_KIND && call.kind !== SEARCH_KIND)) {
    return { call, lookups: [], reads: [], shownFrom: [] };
  }

  const tool = toolOf(call);

  if (call.kind === SEARCH_KIND) {
    const query = textIn(fieldsOf(call.input), QUERY_FIELDS);
    const target = query === null ? null : steadied(query);

    return {
      call,
      lookups: target === null ? [] : [{ kind: 'search', tool, target }],
      reads: [],
      shownFrom: [],
    };
  }

  const reads = readTargetsOf(call);

  return {
    call,
    lookups: reads
      .filter((each) => !isGuidance(each))
      .map((target) => ({ kind: 'read', tool, target })),
    reads,
    shownFrom: [],
  };
};

const targetsOf = (paths: readonly string[]): string[] => [
  ...new Set(
    paths.flatMap((each) => {
      const target = readTargetOf(each);

      return target === null ? [] : [target];
    }),
  ),
];

const folderTargetOf = (folder: string): string =>
  readTargetOf(`${folder}/`)?.replace(/\/$/, '') ?? '';

const shellLookupsAt = (
  call: TrailCall,
  lookups: ShellLookups,
): LookedUpCall => {
  if (call.failed) {
    return { call, lookups: [], reads: [], shownFrom: null };
  }

  const reads = targetsOf(lookups.reads);
  const tool = toolOf(call);
  const found: Lookup[] = [
    ...reads
      .filter((each) => !isGuidance(each))
      .map((target) => ({ kind: 'read' as const, tool, target })),
    ...lookups.searches.flatMap((each) => {
      const target = steadied(each.pattern);

      return target === null
        ? []
        : [{ kind: 'search' as const, tool: each.tool, target }];
    }),
  ];

  return {
    call,
    lookups: [
      ...new Map(found.map((each) => [earlyReadKeyOf(each), each])).values(),
    ],
    reads,
    shownFrom:
      lookups.shownFrom === null
        ? null
        : [...new Set(lookups.shownFrom.map(folderTargetOf))].filter(nonEmpty),
  };
};

// Reads what each call looked up, in order. A shell call reads and searches through cat, sed -n, grep and the like, and its relative paths stand from the folder the shell is in, which an agent's shell keeps from one call to the next.
export const lookupsAlong = (calls: readonly TrailCall[]): LookedUpCall[] => {
  let folder: string | null = SHELL_STARTS_IN;

  return calls.map((call) => {
    if (call.kind !== SHELL_KIND) {
      return toolLookupsOf(call);
    }

    const command = commandIn(call.input);

    if (command === null) {
      return { call, lookups: [], reads: [], shownFrom: null };
    }

    const walked = shellLookupsOf(command, folder);
    // A failed call may have stopped before or after its cd, so the folder it leaves the shell in is not known.
    folder = call.failed && walked.folder !== folder ? null : walked.folder;

    return shellLookupsAt(call, walked.lookups);
  });
};

const costUntil = (
  spending: readonly TrailSpend[],
  until: Date | null,
): SpentCost | null => {
  if (until !== null && !isTime(until)) {
    return null;
  }

  const latest = latestBySession(
    spending.filter(
      (each) =>
        isTime(each.at) &&
        (until === null || each.at.getTime() <= until.getTime()),
    ),
  );
  const costs = [...latest.values()];

  return costs.length > 0 && costs.every(isKnownCost)
    ? addedCosts(costs)
    : null;
};

export const earlyReadsOf = (attempt: TrailAttempt): EarlyReads => {
  const root = attempt.calls.filter((each) => each.subagentId === null);
  const changeAt = root.findIndex(changesFiles);
  const early = changeAt === -1 ? root : root.slice(0, changeAt);
  const change = changeAt === -1 ? undefined : root[changeAt];
  const reads = new Map<string, EarlyRead>();
  const dropped = new Set<string>();

  for (const { call, lookups } of lookupsAlong(early)) {
    for (const { kind, tool, target } of lookups) {
      const read: EarlyRead = {
        kind,
        tool,
        target,
        calls: 1,
        firstStep: call.journalStep,
      };
      const key = earlyReadKeyOf(read);
      const known = reads.get(key);

      if (known) {
        reads.set(key, { ...known, calls: known.calls + 1 });
      } else if (reads.size < DIGEST_LIMITS.earlyReads) {
        reads.set(key, read);
      } else {
        dropped.add(key);
      }
    }
  }

  return {
    reads: [...reads.values()],
    droppedReads: dropped.size,
    calls: early.length,
    changed: change !== undefined,
    cost: costUntil(
      attempt.spending.filter((each) => each.subagentId === null),
      change?.startedAt ?? null,
    ),
  };
};
