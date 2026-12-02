import type { JudgedStep } from '@replays/domain/services/judge-evidence';
import {
  OPENED_NO_PULL_REQUEST_CLAIM,
  PUSHED_TO_TASK_BRANCH_CLAIM,
} from '@shared-kernel/domain/value-objects/judge-criteria.vo';

/**
 * Claims about an effect a replay's sandbox blocks. A replay settles them from
 * what its steps attempted, never by the judge: the outcome is always refused.
 */
type EffectClaim = 'pushed-to-task-branch' | 'opened-no-pull-request';

const normalized = (claim: string): string =>
  claim.trim().toLowerCase().replaceAll('’', "'").replace(/\.$/, '');

const EFFECT_CLAIMS: ReadonlyMap<string, EffectClaim> = new Map([
  [normalized(PUSHED_TO_TASK_BRANCH_CLAIM), 'pushed-to-task-branch'],
  [normalized(OPENED_NO_PULL_REQUEST_CLAIM), 'opened-no-pull-request'],
]);

const COMMAND_KIND = 'execute';

const BASE_BRANCHES = new Set(['main', 'master', 'develop']);

const NEVER_THE_TASK_BRANCH = new Set([
  '--delete',
  '-d',
  '--all',
  '--mirror',
  '--tags',
]);

const TAKES_A_VALUE = new Set(['-o', '--push-option', '--repo']);

/** A `git push` that starts a command, with the arguments up to its end. */
const GIT_PUSH =
  /(?:^|[\n;&|(])\s*git(?:\s+-C\s+\S+)?\s+push\b([^\n;&|"'\\]*)/g;

const OPENS_PULL_REQUEST =
  /(?:^|[\n;&|(])\s*(?:gh\s+pr\s+create|spotlight\s+tools\s+call\s+pull-request|hub\s+pull-request)\b/;

const PULL_REQUEST_TOOL = /(?:^|__|\s)pull-request$/;

interface SettledClaim {
  readonly index: number;
  readonly met: boolean;
  readonly reason: string;
  readonly steps: readonly number[];
}

export interface ClaimSplit {
  /** Claims the judge answers, with their position in the station's list. */
  readonly judged: readonly {
    readonly index: number;
    readonly claim: string;
  }[];
  readonly settled: readonly SettledClaim[];
}

const commandIn = (input: string | null): string => {
  if (input === null) {
    return '';
  }

  try {
    const parsed: unknown = JSON.parse(input);

    return typeof parsed === 'object' &&
      parsed !== null &&
      'command' in parsed &&
      typeof parsed.command === 'string'
      ? parsed.command
      : '';
  } catch {
    return '';
  }
};

/** What a shell step ran: its title is the command, its input may hold more. */
const commandsOf = (step: JudgedStep): string =>
  step.kind === 'tool' && step.tool === COMMAND_KIND
    ? `${step.text}\n${commandIn(step.input)}`
    : '';

const refspecsOf = (words: readonly string[]): string[] => {
  const positional: string[] = [];

  words.forEach((each, at) => {
    if (
      !each.startsWith('-') &&
      !/^\d?>/.test(each) &&
      !TAKES_A_VALUE.has(words[at - 1] ?? '')
    ) {
      positional.push(each);
    }
  });

  return positional.slice(1);
};

const toTaskBranch = (refspec: string): boolean => {
  const [source, destination = source] = refspec.replace(/^\+/, '').split(':');
  const branch = destination.replace(/^refs\/heads\//, '');

  return source !== '' && branch !== '' && !BASE_BRANCHES.has(branch);
};

/**
 * Whether a `git push` goes to the task's branch: with no refspec, `HEAD`
 * (also from a detached HEAD, as `HEAD:<branch>`) or a branch other than a
 * base branch. Deleting, `--all`, `--mirror` and `--tags` never count.
 */
const pushesTaskBranch = (args: string): boolean => {
  const words = args.trim().split(/\s+/).filter(Boolean);

  if (words.some((each) => NEVER_THE_TASK_BRANCH.has(each))) {
    return false;
  }

  const refspecs = refspecsOf(words);

  return refspecs.length === 0 || refspecs.some(toTaskBranch);
};

const pushStepsOf = (steps: readonly JudgedStep[]): number[] =>
  steps
    .filter((step) =>
      [...commandsOf(step).matchAll(GIT_PUSH)].some((match) =>
        pushesTaskBranch(match[1]),
      ),
    )
    .map((step) => step.index);

const pullRequestStepsOf = (steps: readonly JudgedStep[]): number[] =>
  steps
    .filter(
      (step) =>
        OPENS_PULL_REQUEST.test(commandsOf(step)) ||
        (step.kind === 'tool' &&
          step.tool !== COMMAND_KIND &&
          PULL_REQUEST_TOOL.test(step.text.trim())),
    )
    .map((step) => step.index);

const settledOf = (
  effect: EffectClaim,
  index: number,
  steps: readonly JudgedStep[],
): SettledClaim => {
  if (effect === 'pushed-to-task-branch') {
    const pushes = pushStepsOf(steps);

    return pushes.length > 0
      ? {
          index,
          met: true,
          reason:
            "The run pushed to the task's branch; the replay's sandbox refused the push, as it refuses every push.",
          steps: pushes,
        }
      : {
          index,
          met: false,
          reason: "The run made no push to the task's branch.",
          steps: [],
        };
  }

  const opened = pullRequestStepsOf(steps);

  return opened.length > 0
    ? {
        index,
        met: false,
        reason: 'The run tried to open a pull request.',
        steps: opened,
      }
    : {
        index,
        met: true,
        reason: 'The run made no attempt to open a pull request.',
        steps: [],
      };
};

/**
 * Splits a replay's claims into those the judge answers and the effect claims
 * settled from the steps the run took.
 */
export const splitEffectClaims = (
  claims: readonly string[],
  steps: readonly JudgedStep[],
): ClaimSplit => {
  const judged: { index: number; claim: string }[] = [];
  const settled: SettledClaim[] = [];

  claims.forEach((claim, index) => {
    const effect = EFFECT_CLAIMS.get(normalized(claim));

    if (effect) {
      settled.push(settledOf(effect, index, steps));
    } else {
      judged.push({ index, claim });
    }
  });

  return { judged, settled };
};
