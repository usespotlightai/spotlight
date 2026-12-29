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

// On the last line of the command nothing follows the opening, so there is no body.
const HEREDOC =
  /((?<!<)<<(?!<)-?[ \t]*(['"]?)(\w+)\2[^\n]*)(?:(\n)[\s\S]*?(?:\n[ \t]*\3[ \t]*(?=\n|$)|$)|$)/g;

const QUOTE = /['"]/g;

const DOUBLE_QUOTED = /(?:\\.|[^"\\])*/y;

const MASKED = /\uE000(\d+)\uE001/g;

// A lone & ends a pipeline, but not in &&, >&, &>, or the |& pipe.
const PIPELINES = /&&|\|\||[;\n]|(?<![>&|])&(?![&>])/;

const PIPE = /\|&?/;

// A sed flag that edits its files in place: -i, with or without a suffix, alone or among other short flags, or --in-place.
export const SED_IN_PLACE = /^(?:-[A-Za-z]*i|--in-place)/;

const GIT_OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
]);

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

export const unquoted = (word: string): string =>
  word.replace(/^(['"])(.*)\1$/s, '$2');

// A command with its heredoc bodies and quoted text hidden, so that a separator inside them splits nothing.
export interface MaskedCommand {
  readonly text: string;
  readonly hidden: readonly string[];
}

// The text with each quoted part handed to `hide`. A double quote without an end leaves none for the quotes escaped after it, so the text up to there is read once.
const quotesHidden = (
  text: string,
  hide: (content: string) => string,
): string => {
  const shown: string[] = [];
  let from = 0;
  let endlessUntil = 0;

  const endOf = (quote: number): number | null => {
    if (text[quote] === "'") {
      const end = text.indexOf("'", quote + 1);

      return end === -1 ? null : end;
    }
    if (quote < endlessUntil) {
      return null;
    }

    DOUBLE_QUOTED.lastIndex = quote + 1;
    DOUBLE_QUOTED.test(text);

    const end = DOUBLE_QUOTED.lastIndex;

    if (text[end] === '"') {
      return end;
    }
    endlessUntil = end;

    return null;
  };

  for (const { index } of text.matchAll(QUOTE)) {
    const end = index < from ? null : endOf(index);

    if (end !== null) {
      shown.push(text.slice(from, index), hide(text.slice(index + 1, end)));
      from = end + 1;
    }
  }

  return [...shown, text.slice(from)].join('');
};

export const maskedOf = (command: string): MaskedCommand => {
  const hidden: string[] = [];
  const hide = (content: string): string => {
    hidden.push(content);

    return `\uE000${hidden.length - 1}\uE001`;
  };
  const text = quotesHidden(
    command.replace(
      HEREDOC,
      (
        whole: string,
        opening: string,
        _quote: string,
        _word: string,
        body?: string,
      ) => (body === undefined ? whole : `${opening} ${hide('')}`),
    ),
    hide,
  );

  return { text, hidden };
};

export const unmasked = (word: string, masked: MaskedCommand): string =>
  unquoted(
    word.replace(
      MASKED,
      (_, index: string) => masked.hidden[Number(index)] ?? '',
    ),
  );

export const gitCallOf = (
  words: readonly string[],
): { readonly folder: string | null; readonly rest: readonly string[] } => {
  let folder: string | null = null;

  for (let index = 1; index < words.length; index += 1) {
    const word = words[index] ?? '';

    if (GIT_OPTIONS_WITH_VALUE.has(word)) {
      if (word === '-C' || word === '--work-tree') {
        folder = words[index + 1] ?? null;
      }

      index += 1;
    } else if (!word.startsWith('-')) {
      return { folder, rest: words.slice(index) };
    }
  }

  return { folder, rest: [] };
};

export interface CommandSegment {
  readonly text: string;
  readonly words: readonly string[];
}

export const segmentsIn = (command: string): CommandSegment[] =>
  command.split(SEGMENTS).map(segmentOf);

const segmentOf = (text: string): CommandSegment => ({
  text: text.trim(),
  words: unwrapped(text.trim().split(/\s+/).filter(Boolean)),
});

// The pipelines of a masked command, each the commands that pass their output along it, in order.
export const pipelinesIn = (command: string): CommandSegment[][] =>
  command
    .split(PIPELINES)
    .map((pipeline) => pipeline.split(PIPE).map(segmentOf))
    .filter((pipeline) => pipeline.some((each) => each.words.length > 0));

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
