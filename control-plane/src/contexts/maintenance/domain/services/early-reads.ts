import {
  DIGEST_LIMITS,
  type EarlyRead,
  type EarlyReadKind,
  type EarlyReads,
  earlyReadKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { commandSegmentsOf } from '@maintenance/domain/services/shell-commands';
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
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const READ_KIND = 'read';

const SEARCH_KIND = 'search';

const CHANGE_KINDS: ReadonlySet<string> = new Set(['edit', 'delete', 'move']);

const CHANGING_PROGRAMS: ReadonlySet<string> = new Set([
  'rm',
  'mv',
  'cp',
  'mkdir',
  'touch',
  'tee',
  'patch',
  'apply_patch',
  'ln',
  'chmod',
  'truncate',
]);

const GIT_CHANGES: ReadonlySet<string> = new Set([
  'add',
  'am',
  'apply',
  'checkout',
  'cherry-pick',
  'commit',
  'merge',
  'mv',
  'rebase',
  'reset',
  'restore',
  'revert',
  'rm',
  'stash',
  'switch',
]);

const IN_PLACE_EDITORS: ReadonlySet<string> = new Set(['sed', 'perl']);

const IN_PLACE = /^(?:-[A-Za-z]*i|--in-place)/;

const REDIRECT =
  /(?<![=<>&-])\d*>>?\s*(?![&>]|\/dev\/null(?![^\s;&|]))[^\s;&|]/;

const SANDBOX_WORKSPACE = /^\/workspace\/(?:task-[^/]+\/)?/;

const CURRENT_FOLDER = /^(?:\.\/)+/;

const PATH_FIELDS = ['file_path', 'filePath', 'path', 'notebook_path'];

const QUERY_FIELDS = ['pattern', 'query', 'regex', 'q'];

const QUOTED = /'[^']*'|"(?:\\.|[^"\\])*"/g;

const GIT_OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
]);

const gitSubcommandOf = (words: readonly string[]): string | undefined => {
  for (let index = 1; index < words.length; index += 1) {
    const word = words[index] ?? '';

    if (GIT_OPTIONS_WITH_VALUE.has(word)) {
      index += 1;
    } else if (!word.startsWith('-')) {
      return word;
    }
  }

  return undefined;
};

const STASH_READS: ReadonlySet<string> = new Set(['list', 'show']);

const changesInGit = (words: readonly string[]): boolean => {
  const subcommand = gitSubcommandOf(words);

  if (subcommand === undefined || !GIT_CHANGES.has(subcommand)) {
    return false;
  }

  const after = words.slice(words.indexOf(subcommand) + 1);

  return !(subcommand === 'stash' && STASH_READS.has(firstOf(after) ?? ''));
};

const changesInShell = (input: string | null): boolean => {
  const segments = commandSegmentsOf(input);
  const unquoted = segments
    .map((each) => each.text)
    .join(' ; ')
    .replace(QUOTED, "''");

  return (
    REDIRECT.test(unquoted) ||
    segments.some(({ words }) => {
      const program = firstOf(words);

      if (program === undefined) {
        return false;
      }

      if (program === 'git') {
        return changesInGit(words);
      }

      return (
        CHANGING_PROGRAMS.has(program) ||
        (IN_PLACE_EDITORS.has(program) &&
          words.slice(1).some((each) => IN_PLACE.test(each)))
      );
    })
  );
};

export const changesFiles = (call: TrailCall): boolean =>
  !call.failed &&
  ((call.kind !== null && CHANGE_KINDS.has(call.kind)) ||
    (call.kind === SHELL_KIND && changesInShell(call.input)));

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

export const lookupTargetsOf = (
  call: TrailCall,
): { readonly kind: EarlyReadKind; readonly targets: readonly string[] } => {
  const fields = fieldsOf(call.input);

  if (call.kind === SEARCH_KIND) {
    const query = textIn(fields, QUERY_FIELDS);
    const target = query === null ? null : steadied(query);

    return { kind: 'search', targets: target === null ? [] : [target] };
  }

  const named = textIn(fields, PATH_FIELDS);
  const paths =
    call.paths.length > 0 ? call.paths : named === null ? [] : [named];

  return {
    kind: 'read',
    targets: [
      ...new Set(
        paths.flatMap((each) => {
          const target = readTargetOf(each);

          return target === null ? [] : [target];
        }),
      ),
    ],
  };
};

export const isLookup = (call: TrailCall): boolean =>
  !call.failed && (call.kind === READ_KIND || call.kind === SEARCH_KIND);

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

  for (const call of early.filter(isLookup)) {
    const { kind, targets } = lookupTargetsOf(call);
    const tool = toolOf(call);

    for (const target of targets) {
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
