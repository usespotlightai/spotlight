import { DIGEST_LIMITS } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { cut } from '@maintenance/domain/services/trail-calls';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const COMMAND_WORDS = 3;

const CHANGE_FOLDER = 'cd';

const LINE_CONTINUATION = /\\\r?\n/g;

const SEGMENTS = /&&|\|\||[;|\n]|(?<![>&])&(?![&>])/;

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const WORD = /^[a-z][a-z0-9:_-]*$/;

const PYTHON = /^python(?:\d+(?:\.\d+)?)?$/;

const VERSIONED = /^(@?[^@\s]+)@.*$/;

const VALUED_FLAGS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['timeout', new Set(['-s', '--signal', '-k', '--kill-after'])],
  ['env', new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string'])],
  ['nice', new Set(['-n', '--adjustment'])],
  [
    'xargs',
    new Set(['-I', '-i', '-n', '-P', '-L', '-l', '-d', '-s', '-E', '-a']),
  ],
  ['npx', new Set(['-p', '--package', '-c', '--call'])],
]);

const NO_FLAGS: ReadonlySet<string> = new Set();

export const commandIn = (input: string | null): string | null => {
  if (!nonEmpty(input)) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(input);

    return typeof parsed === 'object' &&
      parsed !== null &&
      'command' in parsed &&
      typeof parsed.command === 'string'
      ? parsed.command.replace(LINE_CONTINUATION, ' ')
      : null;
  } catch {
    return null;
  }
};

const withoutAssignments = (words: readonly string[]): string[] => {
  const first = words.findIndex((each) => !ASSIGNMENT.test(each));

  return first === -1 ? [] : words.slice(first);
};

const withoutFlags = (
  words: readonly string[],
  valued: ReadonlySet<string>,
): string[] => {
  let index = 0;

  while (itemAt(words, index)?.startsWith('-') === true) {
    index += valued.has(itemAt(words, index) ?? '') ? 2 : 1;
  }

  return words.slice(index);
};

const baseOf = (program: string): string =>
  program.split('/').filter(Boolean).pop() ?? program;

const unwrapped = (words: readonly string[]): string[] => {
  let rest = withoutAssignments(words);

  for (;;) {
    const first = firstOf(rest);

    if (first === undefined) {
      return [];
    }

    const program = baseOf(first);
    const valued = VALUED_FLAGS.get(program) ?? NO_FLAGS;

    if (program === 'timeout') {
      rest = withoutFlags(rest.slice(1), valued).slice(1);
    } else if (program === 'env') {
      rest = withoutAssignments(withoutFlags(rest.slice(1), valued));
    } else if (program === 'nice' || program === 'xargs') {
      rest = withoutFlags(rest.slice(1), valued);
    } else if (PYTHON.test(program) && itemAt(rest, 1) === '-m') {
      return rest.slice(2);
    } else if (program === 'npx') {
      const named = withoutFlags(rest.slice(1), valued);
      const pkg = firstOf(named);

      return pkg === undefined
        ? []
        : [pkg.replace(VERSIONED, '$1'), ...named.slice(1)];
    } else {
      return [program, ...rest.slice(1)];
    }
  }
};

export interface CommandSegment {
  readonly text: string;
  readonly words: readonly string[];
}

export const segmentsIn = (command: string): CommandSegment[] =>
  command.split(SEGMENTS).map((segment) => ({
    text: segment.trim(),
    words: unwrapped(segment.trim().split(/\s+/).filter(Boolean)),
  }));

const commandSegmentsOf = (input: string | null): CommandSegment[] => {
  const command = commandIn(input);

  return command === null ? [] : segmentsIn(command);
};

export const commandOf = (input: string | null): string | null => {
  const words = commandSegmentsOf(input)
    .map((each) => each.words)
    .find((each) => each.length > 0 && firstOf(each) !== CHANGE_FOLDER);
  const program = words && firstOf(words);

  if (!words || !nonEmpty(program)) {
    return null;
  }

  const after = words.slice(1);
  const plain = after.findIndex((each) => !WORD.test(each));
  const shown = [
    program,
    ...(plain === -1 ? after : after.slice(0, plain)),
  ].slice(0, COMMAND_WORDS);

  return cut(shown.join(' '), DIGEST_LIMITS.command);
};
