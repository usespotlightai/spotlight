import type {
  BaseChecks,
  CheckSuite,
  FailedCheck,
} from '@github/application/dto/pull-request-activity.dto';
import { startOf } from '@shared-kernel/domain/cut';
import { endOf } from '@shared-kernel/domain/end-of';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const LOG_LINES = 40;

// Next to the failed tests, a short end of the log still shows an error after them, as of a later step.
const LOG_LINES_AFTER_TESTS = 10;

const LOG_CHARACTERS = 4_000;

const SUMMARY_LINES = 40;

const SUMMARY_CHARACTERS = 2_000;

const CHECKS_DETAILED = 5;

// Past this, further checks are named but not detailed, so the failed tests of many checks cannot swamp the brief.
const DETAILS_CHARACTERS = 12_000;

const COMMIT_SHOWN = 7;

export interface FailedChecks {
  readonly checks: readonly FailedCheck[];
  // How the suite ended. GitHub may list no check of one whose workflow it could not start.
  readonly conclusion: CheckSuite['conclusion'];
  // The branch the pull request merges into, when GitHub named it.
  readonly base: string | null;
  readonly baseChecks: BaseChecks | null;
}

const headOf = (summary: string): string =>
  startOf(
    summary.split('\n').slice(0, SUMMARY_LINES).join('\n'),
    SUMMARY_CHARACTERS,
  );

const lastLogLines = (log: string, lines = LOG_LINES): string =>
  endOf(log.trimEnd().split('\n').slice(-lines).join('\n'), LOG_CHARACTERS);

const fenced = (text: string): string => {
  const longest = Math.max(
    0,
    ...(text.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = '`'.repeat(Math.max(3, longest + 1));

  return `${fence}text\n${text}\n${fence}`;
};

const branchOf = (base: string | null): string =>
  nonEmpty(base) ? `\`${base}\`` : 'its base branch';

const testedOf = (check: FailedCheck, base: string | null): string | null => {
  switch (check.tested) {
    case 'merge':
      return `It ran on this branch merged with ${branchOf(base)}, not on the branch alone.`;
    case 'head':
      return 'It ran on the head of this branch.';
    case null:
      return null;
  }
};

const evidenceOf = (check: FailedCheck): string | null => {
  const shown = check.tests.length > 0 || check.failures.length > 0;
  const log =
    check.log !== null && check.log.trim() !== ''
      ? lastLogLines(check.log, shown ? LOG_LINES_AFTER_TESTS : LOG_LINES)
      : null;
  const end = nonEmpty(log) ? `The end of its log:\n\n${fenced(log)}` : null;

  if (shown) {
    return [
      check.tests.length > 0
        ? `Failed tests:\n${check.tests.map((each) => `- ${each}`).join('\n')}`
        : null,
      check.failures.length > 0
        ? `Why:\n\n${fenced(check.failures.join('\n'))}`
        : null,
      end,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (end !== null) {
    return end;
  }

  return check.summary !== null && check.summary.trim() !== ''
    ? headOf(check.summary.trim())
    : null;
};

const detailOf = (check: FailedCheck, base: string | null): string | null => {
  const tested = testedOf(check, base);
  const evidence = evidenceOf(check);

  if (!nonEmpty(check.step) && !nonEmpty(evidence)) {
    return null;
  }

  const failed = nonEmpty(check.step)
    ? `**${check.name}** failed at the step "${check.step}".`
    : `**${check.name}** failed.`;

  return [[failed, tested].filter(Boolean).join(' '), evidence]
    .filter(Boolean)
    .join('\n\n');
};

const baseStateOf = (baseChecks: BaseChecks): string => {
  const at = `\`${baseChecks.branch}\` (${baseChecks.commit.slice(0, COMMIT_SHOWN)})`;

  switch (baseChecks.state) {
    case 'failing':
      return `The latest checks on ${at} fail too${
        baseChecks.failed.length > 0 ? `: ${baseChecks.failed.join(', ')}` : ''
      }. \`${baseChecks.branch}\` itself is red, so this failure may not come from this change.`;
    case 'passing':
      return `The latest checks on ${at} pass.`;
    case 'pending':
      return `The latest checks on ${at} are still running.`;
    case 'cancelled':
      return `The latest checks on ${at} were cancelled.`;
    case 'none':
      return `No checks ran on the latest commit of ${at}.`;
  }
};

type Ran = 'merge' | 'maybe-merge' | 'head';

const ranOn = (checks: readonly FailedCheck[]): Ran => {
  if (checks.some((each) => each.tested === 'merge')) {
    return 'merge';
  }

  return checks.some((each) => each.tested === null) ? 'maybe-merge' : 'head';
};

const mergeInstruction = (base: string | null, ran: Ran): string => {
  const merged = nonEmpty(base)
    ? `\`git fetch origin ${base} && git merge --no-edit origin/${base}\``
    : '`git merge` the latest base branch';
  const from = `a failure can come from ${branchOf(base)} or from how this change meets it, even when the branch alone passes.`;

  return [
    ran === 'merge'
      ? `A check that ran on the merge with ${branchOf(base)} tested more than this branch, so ${from}`
      : `GitHub Actions runs the pull_request workflows of a pull request on its merge with ${branchOf(base)}; if these checks ran so, ${from}`,
    `Before you conclude, reproduce it on the merge: ${merged} locally, then run the failed tests.`,
    `If they fail there and ${branchOf(base)} alone fails them too, ${branchOf(base)} is broken: say so, name the tests and what in ${branchOf(base)} breaks them, and offer to fix it; a re-run would fail the same way.`,
    'If they fail only on the merge, fix this branch.',
    'Only when they pass on the merge too, for example a flaky test, do not change code for it: say that the failure is outside the change, name the failed test, and ask a person to re-run the checks.',
  ].join(' ');
};

const UNREAD = 'Spotlight could not read the logs of these checks.';

const TIMED_OUT = 'These checks ran out of time.';

const STOPPED = 'GitHub stopped these checks before any step ran.';

// GitHub does not say why, and names causes outside the repository's files too.
const NOT_STARTED =
  'GitHub could not start the workflow. Check whether this change broke its workflow file, and fix it if so. If it did not, say so and ask a person to look at the workflow run on GitHub.';

const OUTSIDE_THE_CHANGE =
  'If a failure is outside the change of this task, for example a flaky test, do not change code for it. Say that the failure is outside the change, name the failed test, and ask a person to re-run the checks.';

const withinBudget = (details: readonly string[]): string[] => {
  const kept: string[] = [];
  let used = 0;

  for (const each of details) {
    if (kept.length > 0 && used + each.length > DETAILS_CHARACTERS) {
      break;
    }

    kept.push(each);
    used += each.length;
  }

  return kept;
};

export const failedChecksMessage = ({
  checks,
  conclusion,
  base,
  baseChecks,
}: FailedChecks): string | null => {
  const startupFailed = conclusion === 'startup_failure';

  if (checks.length === 0) {
    return startupFailed ? NOT_STARTED : null;
  }

  const ran = ranOn(checks);
  const stopped = checks.every((each) => each.cause === 'infrastructure');
  const details = checks
    .map((each) => detailOf(each, base))
    .filter((each) => each !== null);

  return [
    `Failed: ${checks.map((check) => check.name).join(', ')}.`,
    conclusion === 'timed_out' ? TIMED_OUT : null,
    ...withinBudget(details.slice(0, CHECKS_DETAILED)),
    stopped ? STOPPED : details.length === 0 ? UNREAD : null,
    startupFailed ? NOT_STARTED : null,
    baseChecks ? baseStateOf(baseChecks) : null,
    startupFailed && stopped
      ? null
      : ran === 'head'
        ? OUTSIDE_THE_CHANGE
        : mergeInstruction(base, ran),
  ]
    .filter(Boolean)
    .join('\n\n');
};
