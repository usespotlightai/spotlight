import { commandIn } from '@maintenance/domain/services/shell-commands';
import type { ConfigCause } from '@maintenance/domain/value-objects/config-cause';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { cut } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const MAX_QUOTE = 300;

const SHORTEST_COMMAND = 4;

const LIST_ITEM = /^(?:[-*+]|\d+[.)])\s+/;

const SENTENCE_END = /(?<=[.!?])\s+/;

const CLAUSE_END = /[.;:!?](?=\s|$)/;

// Words that ask for a call more than once, in the sentence that names it.
const REPEATS =
  /\b(?:repeat\w*|retr(?:y|ies|ied)|re-?run\w*|twice|(?:two|three|four|five|\d+) times|in a row)\b/i;

// Or a later sentence of the same paragraph that asks for "the same command" again.
const SAME_AGAIN = /\bsame command\b.*\b(?:again|until)\b/i;

const NOT_RUN =
  /\b(?:do not|don['’]t|never|must not|should not|shouldn['’]t)\s+(?:run|use|call|execute|invoke)\b/gi;

const THE_CHECK =
  /\b(?:the|station|any|its|these|those)\s+(?:station\s+)?checks?(?![\w-])/i;

// Words of a check's script that say how it runs, not what it checks.
const SCRIPT_WORDS: ReadonlySet<string> = new Set([
  'base',
  'bash',
  'case',
  'changed',
  'diff',
  'done',
  'echo',
  'elif',
  'else',
  'esac',
  'exit',
  'false',
  'files',
  'find',
  'grep',
  'head',
  'json',
  'lock',
  'main',
  'make',
  'master',
  'name',
  'node',
  'only',
  'origin',
  'package',
  'pnpm',
  'refs',
  'spotlight',
  'then',
  'true',
  'while',
  'xargs',
  'yarn',
]);

const spaced = (text: string): string => text.replace(/\s+/g, ' ').trim();

// The paragraphs and list items of a prompt, each on one line.
const unitsOf = (prompt: string): string[] => {
  const units: string[] = [];
  let lines: string[] = [];

  for (const line of prompt.split(/\r?\n/).map((each) => each.trim())) {
    if (line === '' || LIST_ITEM.test(line)) {
      units.push(lines.join(' '));
      lines = [];
    }

    if (line !== '') {
      lines.push(line);
    }
  }

  return [...units, lines.join(' ')].map(spaced).filter(nonEmpty);
};

const BOUNDARY = /[\w\-./:]/;

const names = (text: string, command: string): boolean => {
  const haystack = text.toLowerCase();
  const needle = command.toLowerCase();

  for (
    let at = haystack.indexOf(needle);
    at >= 0;
    at = haystack.indexOf(needle, at + 1)
  ) {
    const before = haystack[at - 1] ?? ' ';
    const after = haystack[at + needle.length] ?? ' ';

    if (!BOUNDARY.test(before) && !BOUNDARY.test(after)) {
      return true;
    }
  }

  return false;
};

const repeatedCommandsOf = (finding: UsageFinding): string[] => {
  const [, subjectCommand = null] = textsOf(finding.subject);
  const commands = [
    ...finding.examples.map((each) => commandIn(each.output)),
    subjectCommand?.includes(' ') ? subjectCommand : null,
  ];

  return [
    ...new Set(
      commands.flatMap((each) =>
        each !== null && spaced(each).length >= SHORTEST_COMMAND
          ? [spaced(each)]
          : [],
      ),
    ),
  ];
};

const textsOf = (subject: string | null): readonly (string | null)[] => {
  try {
    const parsed: unknown = JSON.parse(subject ?? '');

    return Array.isArray(parsed)
      ? parsed.map((each) => (typeof each === 'string' ? each : null))
      : [];
  } catch {
    return [];
  }
};

// A sentence of the prompt that names the repeated command and asks for it more than once, or its paragraph when a later sentence asks for the same command again.
const askedRepeat = (finding: UsageFinding, prompt: string): string | null => {
  const commands = repeatedCommandsOf(finding);
  const named = (text: string): boolean =>
    commands.some((command) => names(text, command));

  for (const unit of unitsOf(prompt)) {
    const sentences = unit.split(SENTENCE_END);
    const asked = sentences.find((each) => REPEATS.test(each) && named(each));

    if (asked !== undefined) {
      return asked;
    }

    const first = sentences.findIndex(named);

    if (
      first >= 0 &&
      sentences.slice(first + 1).some((each) => SAME_AGAIN.test(each))
    ) {
      return unit;
    }
  }

  return null;
};

const checkWordsOf = (command: string): string[] =>
  (command.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []).filter(
    (each) => !SCRIPT_WORDS.has(each),
  );

// A word, or its plural or the tool that does it: "tests" for test, "formatter" for format.
const SAME_WORD_ENDINGS = ['', 's', 'es', 'er', 'ers', 'ter', 'ters'];

const namesTheCheck = (said: string, checkWords: readonly string[]): boolean =>
  THE_CHECK.test(said) ||
  (said.toLowerCase().match(/[a-z][a-z0-9]*/g) ?? []).some((word) =>
    checkWords.some((each) =>
      SAME_WORD_ENDINGS.some((ending) => word === `${each}${ending}`),
    ),
  );

// A sentence of the prompt that tells the agents not to run the check, or a tool the check runs.
const askedNotToCheck = (
  finding: UsageFinding,
  prompt: string,
): string | null => {
  const [, command = null] = textsOf(finding.subject);

  if (!nonEmpty(command)) {
    return null;
  }

  const checkWords = checkWordsOf(command);

  for (const sentence of unitsOf(prompt).flatMap((unit) =>
    unit.split(SENTENCE_END),
  )) {
    for (const match of sentence.matchAll(NOT_RUN)) {
      const rest = sentence.slice(match.index + match[0].length);
      const said = rest.split(CLAUSE_END)[0] ?? rest;

      if (namesTheCheck(said, checkWords)) {
        return sentence;
      }
    }
  }

  return null;
};

// The station prompt asks for what a usage pattern finds: the cause is its config, not the code.
export const promptCauseOf = (
  finding: UsageFinding,
  prompt: string | null,
): ConfigCause | null => {
  if (prompt === null || !nonEmpty(prompt.trim())) {
    return null;
  }

  const quote =
    finding.detector === 'retry-loop'
      ? askedRepeat(finding, prompt)
      : finding.detector === 'checks-after-hand-over'
        ? askedNotToCheck(finding, prompt)
        : null;

  return quote === null
    ? null
    : { kind: 'prompt', quote: cut(quote, MAX_QUOTE) };
};
