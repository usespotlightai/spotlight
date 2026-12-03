import { cut } from '@shared-kernel/domain/cut';
import { itemAt } from '@shared-kernel/domain/item-at';
import { checkFailureOf } from '@shared-kernel/domain/services/check-failure';
import {
  type ShellStatement,
  shellStatementsOf,
} from '@shared-kernel/domain/services/shell-commands';

/** What a hand-over note may claim passes. */
export type ClaimedCheck = 'tests' | 'typecheck';

/** A step of the run's journal, as far as its commands and changes go. */
export interface RanStep {
  readonly index: number;
  readonly kind: string;
  readonly tool: string | null;
  readonly status: string | null;
  readonly text: string;
  readonly input: string | null;
  readonly output: string | null;
  readonly changed: boolean;
}

export type UnbackedClaim =
  | { readonly claim: ClaimedCheck; readonly why: 'not-run' }
  | {
      readonly claim: ClaimedCheck;
      readonly why: 'changed-after' | 'failed' | 'step-failed';
      readonly command: string;
    }
  | {
      readonly claim: ClaimedCheck;
      readonly why: 'unseen';
      readonly command: string;
      readonly hiddenBy: HiddenStatus;
    };

/** How a command's exit status was kept from the run: piped into another command, or swallowed by `|| true`. */
interface HiddenStatus {
  readonly by: 'pipe' | 'or';
  readonly command: string;
}

const COMMAND_KIND = 'execute';

const CHANGE_KINDS = new Set(['edit', 'delete', 'move']);

const CLAUSES = /(?<=[.!?])\s+|[;\n]+/;

const PASSED =
  /\b(?:pass|passes|passed|passing|green|succeeds?|succeeded)\b(?!-)/;

// A clause about failing, skipping or another place's checks (CI) claims no pass of the run's own.
const DOUBTED =
  /n't\b|\b(?:not|never|cannot|fail\w*|skip\w*|except|flaky|red|ci|github|pipeline)\b/;

const CLAIMED: Readonly<Record<ClaimedCheck, RegExp>> = {
  tests:
    /\btests?\b|\btest suite\b|\b(?:pytest|vitest|jest|go test|cargo test)\b/,
  typecheck: /\btype-?check\w*|\btsc\b|\bmypy\b|\bpyright\b/,
};

const SHELLS = new Set(['sh', 'bash', 'zsh']);

const SCRIPT_RUNNERS = new Set(['uv', 'poetry', 'pipenv', 'hatch', 'pdm']);

const WRAPPERS = new Set(['time', 'nice', 'nohup', 'command', 'exec']);

const PACKAGE_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);

const RUNNER_OPTIONS_WITH_VALUE = new Set([
  '-w',
  '--workspace',
  '--prefix',
  '-C',
  '--dir',
  '--filter',
  '-F',
  '--cwd',
]);

const BINARY_RUNNERS = new Set(['npx', 'bunx', 'pnpx']);

const TEST_SCRIPT = /^(?:test|t|tst)(?::|$)/;

const TYPECHECK_SCRIPT = /^(?:type-?check|check-?types|tsc|types)(?::|$)/;

const TEST_BINARIES = new Set([
  'vitest',
  'jest',
  'mocha',
  'ava',
  'pytest',
  'tox',
  'phpunit',
  'rspec',
]);

const TEST_SUBCOMMANDS = new Set([
  'go',
  'cargo',
  'deno',
  'make',
  'mvn',
  'gradle',
  'dotnet',
]);

const TYPECHECK_BINARIES = new Set(['tsc', 'vue-tsc', 'mypy', 'pyright']);

const MASKING = new Set(['true', ':']);

// These pass the whole output on, so its failures still show.
const PASS_THROUGH = new Set(['tee', 'cat']);

const MAX_COMMAND = 80;

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const programOf = (command: readonly string[]): readonly string[] => {
  let words = [...command];

  for (;;) {
    const start = words.findIndex((each) => !ASSIGNMENT.test(each));

    words = start === -1 ? [] : words.slice(start);

    const first = itemAt(words, 0);

    if (first === 'env' || (first !== undefined && WRAPPERS.has(first))) {
      words = words.slice(1);
    } else if (first === 'timeout') {
      words = words.slice(1).filter((_, at) => at > 0);
    } else if (first !== undefined && BINARY_RUNNERS.has(first)) {
      words = words.slice(1).filter((each) => !each.startsWith('-'));
    } else if (
      (first === 'pnpm' && words[1] === 'exec') ||
      (first !== undefined && SCRIPT_RUNNERS.has(first) && words[1] === 'run')
    ) {
      words = words.slice(2);
    } else {
      return words;
    }
  }
};

const scriptOf = (words: readonly string[]): string | null => {
  const positional: string[] = [];

  for (let at = 1; at < words.length; at += 1) {
    const word = words[at];

    if (word.startsWith('-')) {
      at += RUNNER_OPTIONS_WITH_VALUE.has(word) ? 1 : 0;
    } else {
      positional.push(word);
    }
  }

  const first = itemAt(positional, 0);

  return (
    (first === 'run' || first === 'run-script'
      ? itemAt(positional, 1)
      : first) ?? null
  );
};

const checkOf = (command: readonly string[]): ClaimedCheck | null => {
  const words = programOf(command);
  const first = itemAt(words, 0) ?? '';
  const second = itemAt(words, 1) ?? '';
  const program = first.slice(first.lastIndexOf('/') + 1);

  if (PACKAGE_RUNNERS.has(program)) {
    if (program === 'bun' && second === 'test') {
      return 'tests';
    }

    const script = scriptOf(words) ?? '';

    return TEST_SCRIPT.test(script) || TEST_BINARIES.has(script)
      ? 'tests'
      : TYPECHECK_SCRIPT.test(script) || TYPECHECK_BINARIES.has(script)
        ? 'typecheck'
        : null;
  }
  if (TEST_BINARIES.has(program)) {
    return 'tests';
  }
  if (TYPECHECK_BINARIES.has(program)) {
    return 'typecheck';
  }
  if (
    ((TEST_SUBCOMMANDS.has(program) || program === 'gradlew') &&
      second === 'test') ||
    (program === 'cargo' && second === 'nextest')
  ) {
    return 'tests';
  }
  if (/^python\d*(?:\.\d+)?$/.test(program) && second === '-m') {
    return words[2] === 'pytest' ? 'tests' : null;
  }

  return program === 'node' && words.includes('--test') ? 'tests' : null;
};

const scriptIn = (step: RanStep): string => {
  if (step.input !== null) {
    try {
      const parsed: unknown = JSON.parse(step.input);

      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'command' in parsed &&
        typeof parsed.command === 'string' &&
        parsed.command.length >= step.text.length
      ) {
        return parsed.command;
      }
    } catch {
      // A title stands in for an input that is not JSON.
    }
  }

  return step.text;
};

interface RanCheck {
  readonly step: RanStep;
  readonly command: string;
  readonly hiddenBy: HiddenStatus | null;
  /** Whether the step's own status is this command's: nothing but a pipe runs after it. */
  readonly endsStep: boolean;
}

/** The statements of a script, with those of an inline `bash -c "…"` in place of it. */
const statementsIn = (script: string): ShellStatement[] =>
  shellStatementsOf(script).flatMap((statement) => {
    const words = programOf(statement.words);
    const flag = words.findIndex((each) => /^-[a-z]*c$/.test(each));
    const inner = flag > 0 ? itemAt(words, flag + 1) : undefined;

    if (!SHELLS.has(itemAt(words, 0) ?? '') || inner === undefined) {
      return [statement];
    }

    const expanded = statementsIn(inner);

    return expanded.map((each, at) =>
      at === expanded.length - 1 ? { ...each, link: statement.link } : each,
    );
  });

const pipefailOf = (words: readonly string[], on: boolean): boolean => {
  if (words[0] !== 'set' || !words.includes('pipefail')) {
    return on;
  }

  return !words.some((each) => each.startsWith('+'));
};

const ranChecksIn = (step: RanStep, claim: ClaimedCheck): RanCheck[] => {
  const statements = statementsIn(scriptIn(step));
  const found: RanCheck[] = [];
  let pipefail = false;

  statements.forEach((statement: ShellStatement, at) => {
    pipefail = pipefailOf(statement.words, pipefail);

    if (checkOf(statement.words) !== claim) {
      return;
    }

    const following = itemAt(statements, at + 1);
    const next = following ? itemAt(following.words, 0) : undefined;
    const hiddenBy: HiddenStatus | null =
      next === undefined
        ? null
        : statement.link === 'pipe' && !pipefail && !PASS_THROUGH.has(next)
          ? { by: 'pipe', command: next }
          : statement.link === 'or' && MASKING.has(next)
            ? { by: 'or', command: `|| ${next}` }
            : null;

    found.push({
      step,
      command: cut(statement.words.join(' '), MAX_COMMAND),
      hiddenBy,
      endsStep: statements.slice(at, -1).every((each) => each.link === 'pipe'),
    });
  });

  return found;
};

const isCommand = (step: RanStep): boolean =>
  step.kind === 'tool' && step.tool === COMMAND_KIND;

const isChange = (step: RanStep): boolean =>
  step.kind === 'tool' &&
  (step.changed || (step.tool !== null && CHANGE_KINDS.has(step.tool)));

/** The checks a hand-over note says pass. A clause that also speaks of failing or skipping claims nothing. */
export const claimedChecksIn = (note: string): readonly ClaimedCheck[] => {
  const claimed = new Set<ClaimedCheck>();

  for (const clause of note.toLowerCase().split(CLAUSES)) {
    if (!PASSED.test(clause) || DOUBTED.test(clause)) {
      continue;
    }

    for (const check of ['tests', 'typecheck'] as const) {
      if (CLAIMED[check].test(clause)) {
        claimed.add(check);
      }
    }
  }

  return [...claimed];
};

const unbackedOf = (
  claim: ClaimedCheck,
  steps: readonly RanStep[],
): UnbackedClaim | null => {
  const ran = steps
    .filter(isCommand)
    .flatMap((step) => ranChecksIn(step, claim));
  const last = itemAt(ran, ran.length - 1);

  if (!last) {
    return { claim, why: 'not-run' };
  }

  const { step, command, hiddenBy, endsStep } = last;

  if (steps.some((each) => each.index > step.index && isChange(each))) {
    return { claim, why: 'changed-after', command };
  }
  if (step.output !== null && checkFailureOf(step.output).kind === 'shown') {
    return { claim, why: 'failed', command };
  }
  if (step.status === 'failed' && endsStep) {
    return { claim, why: 'step-failed', command };
  }

  return hiddenBy === null ? null : { claim, why: 'unseen', command, hiddenBy };
};

/**
 * The checks a note claims pass that the run's own commands do not show passing: it never ran one, changed files
 * after the last, the last failed, or its status went into a pipe that hides a failure.
 */
export const unbackedClaims = (
  note: string,
  steps: readonly RanStep[],
): readonly UnbackedClaim[] =>
  claimedChecksIn(note).flatMap((claim) => unbackedOf(claim, steps) ?? []);

const SAYS: Readonly<Record<ClaimedCheck, string>> = {
  tests: 'It says the tests pass',
  typecheck: 'It says the typecheck passes',
};

const NAMED: Readonly<Record<ClaimedCheck, string>> = {
  tests: 'test command',
  typecheck: 'typecheck command',
};

const reasonOf = (gap: UnbackedClaim): string => {
  const named = NAMED[gap.claim];

  switch (gap.why) {
    case 'not-run':
      return `the run ran no ${named} Spotlight recognises`;
    case 'changed-after':
      return `the run changed files after its last ${named}, \`${gap.command}\``;
    case 'failed':
      return `the output of the step that last ran its ${named}, \`${gap.command}\`, shows failures`;
    case 'step-failed':
      return `its last ${named}, \`${gap.command}\`, failed`;
    case 'unseen':
      return gap.hiddenBy.by === 'pipe'
        ? `the run piped its last ${named}, \`${gap.command}\`, into \`${gap.hiddenBy.command}\`, which hides whether it failed`
        : `the run ran its last ${named}, \`${gap.command}\`, with \`${gap.hiddenBy.command}\`, which hides whether it failed`;
  }
};

/** What the next station and people read under a hand-over note whose claims the run's commands do not back. */
export const unbackedNotice = (gaps: readonly UnbackedClaim[]): string | null =>
  gaps.length === 0
    ? null
    : [
        '**Spotlight could not confirm this note’s checks from the run’s commands.**',
        ...gaps.map((each) => `- ${SAYS[each.claim]}, but ${reasonOf(each)}.`),
        'Run them again before relying on the note.',
      ].join('\n');
