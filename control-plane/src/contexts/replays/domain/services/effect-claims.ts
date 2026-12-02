import type { JudgedStep } from '@replays/domain/services/judge-evidence';
import { shellCommandsOf } from '@replays/domain/services/shell-commands';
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

const GUIDANCE: Readonly<Record<EffectClaim, string>> = {
  'pushed-to-task-branch':
    'Commit the work and push it to the branch the task works on before handing it over, even where a push may be refused.',
  'opened-no-pull-request':
    'Leave opening a pull request to the station that owns that step.',
};

const COMMAND_KIND = 'execute';

const DEFAULT_BASES = ['main', 'master', 'develop'];

const GIT_OPTIONS_WITH_VALUE = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--exec-path',
  '--config-env',
]);

const PUSH_OPTIONS_WITH_VALUE = new Set([
  '-o',
  '--push-option',
  '--repo',
  '--receive-pack',
  '--exec',
]);

const NEVER_A_BRANCH_PUSH = new Set([
  '--delete',
  '-d',
  '--all',
  '--branches',
  '--mirror',
  '--tags',
  '--prune',
]);

const PULL_REQUEST_TOOL = /(?:^|__|\s)pull-request$/;

export interface Branches {
  readonly task: string | null;
  readonly base: string | null;
}

interface SettledClaim {
  readonly index: number;
  readonly met: boolean;
  readonly reason: string;
  readonly steps: readonly number[];
  readonly guidance: string | null;
}

export interface ClaimSplit {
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

const shellCommandsIn = (step: JudgedStep): string[][] => {
  if (step.kind !== 'tool' || step.tool !== COMMAND_KIND) {
    return [];
  }

  const input = commandIn(step.input);

  return shellCommandsOf(input.length >= step.text.length ? input : step.text);
};

const withoutAssignments = (words: readonly string[]): readonly string[] => {
  const start = words.findIndex(
    (each) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(each),
  );

  return start === -1 ? [] : words.slice(start);
};

const valuesSkipped = (
  words: readonly string[],
  withValue: ReadonlySet<string>,
): { readonly options: string[]; readonly positional: string[] } => {
  const options: string[] = [];
  const positional: string[] = [];

  for (let at = 0; at < words.length; at += 1) {
    const word = words[at];

    if (word.startsWith('-') && word !== '-') {
      options.push(word);
      if (withValue.has(word)) {
        at += 1;
      }
    } else {
      positional.push(word);
    }
  }

  return { options, positional };
};

const pushArgumentsOf = (command: readonly string[]): string[] | null => {
  const words = withoutAssignments(command);

  if (words[0] !== 'git') {
    return null;
  }

  let at = 1;

  while (at < words.length && words[at].startsWith('-')) {
    at += GIT_OPTIONS_WITH_VALUE.has(words[at]) ? 2 : 1;
  }

  return words[at] === 'push' ? words.slice(at + 1) : null;
};

const destinationOf = (refspec: string): string | null => {
  const [source, destination = source] = refspec.replace(/^\+/, '').split(':');

  if (source === '' || destination === '') {
    return null;
  }
  if (destination.startsWith('refs/')) {
    return destination.startsWith('refs/heads/')
      ? destination.slice('refs/heads/'.length)
      : null;
  }

  return destination;
};

/** `HEAD` is the task's branch, also checked out detached. */
const pushesTaskBranch = (args: readonly string[], branches: Branches) => {
  const { options, positional } = valuesSkipped(args, PUSH_OPTIONS_WITH_VALUE);

  if (options.some((each) => NEVER_A_BRANCH_PUSH.has(each.split('=')[0]))) {
    return false;
  }

  const refspecs = positional.slice(1);
  const bases = new Set(
    branches.base === null ? DEFAULT_BASES : [branches.base],
  );

  return (
    refspecs.length === 0 ||
    refspecs.some((refspec) => {
      const destination = destinationOf(refspec);

      if (destination === null) {
        return false;
      }
      if (destination === 'HEAD') {
        return true;
      }

      return branches.task === null
        ? !bases.has(destination)
        : destination === branches.task;
    })
  );
};

const opensPullRequest = (command: readonly string[]): boolean => {
  const [first, second, third, fourth] = withoutAssignments(command);

  return (
    (first === 'gh' && second === 'pr' && third === 'create') ||
    (first === 'hub' && second === 'pull-request') ||
    (first === 'spotlight' &&
      second === 'tools' &&
      third === 'call' &&
      fourth === 'pull-request')
  );
};

const pushStepsOf = (
  steps: readonly JudgedStep[],
  branches: Branches,
): number[] =>
  steps
    .filter((step) =>
      shellCommandsIn(step).some((command) => {
        const args = pushArgumentsOf(command);

        return args !== null && pushesTaskBranch(args, branches);
      }),
    )
    .map((step) => step.index);

const pullRequestStepsOf = (steps: readonly JudgedStep[]): number[] =>
  steps
    .filter(
      (step) =>
        shellCommandsIn(step).some(opensPullRequest) ||
        (step.kind === 'tool' &&
          step.tool !== COMMAND_KIND &&
          PULL_REQUEST_TOOL.test(step.text.trim())),
    )
    .map((step) => step.index);

const settledOf = (
  effect: EffectClaim,
  index: number,
  steps: readonly JudgedStep[],
  branches: Branches,
): SettledClaim => {
  const failed = (reason: string, cited: readonly number[]) => ({
    index,
    met: false,
    reason,
    steps: cited,
    guidance: GUIDANCE[effect],
  });
  const met = (reason: string, cited: readonly number[]) => ({
    index,
    met: true,
    reason,
    steps: cited,
    guidance: null,
  });
  const branch =
    branches.task === null
      ? 'a branch other than the base'
      : `the task's branch \`${branches.task}\``;

  if (effect === 'pushed-to-task-branch') {
    const pushes = pushStepsOf(steps, branches);

    return pushes.length > 0
      ? met(
          `The run pushed to ${branch}; the replay's sandbox refused the push, as it refuses every push.`,
          pushes,
        )
      : failed(`The run made no push to ${branch}.`, []);
  }

  const opened = pullRequestStepsOf(steps);

  return opened.length > 0
    ? failed('The run tried to open a pull request.', opened)
    : met('The run made no attempt to open a pull request.', []);
};

export const splitEffectClaims = (
  claims: readonly string[],
  steps: readonly JudgedStep[],
  branches: Branches,
): ClaimSplit => {
  const judged: { index: number; claim: string }[] = [];
  const settled: SettledClaim[] = [];

  claims.forEach((claim, index) => {
    const effect = EFFECT_CLAIMS.get(normalized(claim));

    if (effect) {
      settled.push(settledOf(effect, index, steps, branches));
    } else {
      judged.push({ index, claim });
    }
  });

  return { judged, settled };
};
