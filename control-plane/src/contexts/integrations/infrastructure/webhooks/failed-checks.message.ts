import type {
  BaseChecks,
  FailedCheck,
} from '@github/application/dto/pull-request-activity.dto';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const LOG_LINES = 40;

// Next to the failed tests, a short end of the log still shows an error after them, as of a later step.
const LOG_LINES_AFTER_TESTS = 10;

const LOG_CHARACTERS = 4_000;

const SUMMARY_LINES = 40;

const SUMMARY_CHARACTERS = 2_000;

const CHECKS_DETAILED = 5;

const COMMIT_SHOWN = 7;

export interface FailedChecks {
  readonly checks: readonly FailedCheck[];
  // The branch the pull request merges into, when GitHub named it.
  readonly base: string | null;
  readonly baseChecks: BaseChecks | null;
}

const headOf = (summary: string): string =>
  summary
    .split('\n')
    .slice(0, SUMMARY_LINES)
    .join('\n')
    .slice(0, SUMMARY_CHARACTERS);

const lastLogLines = (log: string, lines = LOG_LINES): string =>
  log.trimEnd().split('\n').slice(-lines).join('\n').slice(-LOG_CHARACTERS);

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

const onMerge = (checks: readonly FailedCheck[]): boolean =>
  checks.some((each) => each.tested === 'merge') ||
  checks.every((each) => each.tested === null);

const mergeInstruction = (base: string | null): string => {
  const merged = nonEmpty(base)
    ? `\`git fetch origin ${base} && git merge --no-edit origin/${base}\``
    : '`git merge` the latest base branch';

  return [
    `The checks of a pull request test this branch merged with ${branchOf(base)}, so a failure can come from ${branchOf(base)} or from how this change meets it, even when the branch alone passes.`,
    `Before you conclude, reproduce it on the merge: ${merged} locally, then run the failed tests.`,
    `If they fail there and ${branchOf(base)} alone fails them too, ${branchOf(base)} is broken: say so, name the tests and what in ${branchOf(base)} breaks them, and offer to fix it; a re-run would fail the same way.`,
    'If they fail only on the merge, fix this branch.',
    'Only when they pass on the merge too, for example a flaky test, do not change code for it: say that the failure is outside the change, name the failed test, and ask a person to re-run the checks.',
  ].join(' ');
};

const OUTSIDE_THE_CHANGE =
  'If a failure is outside the change of this task, for example a flaky test, do not change code for it. Say that the failure is outside the change, name the failed test, and ask a person to re-run the checks.';

export const failedChecksMessage = ({
  checks,
  base,
  baseChecks,
}: FailedChecks): string | null =>
  checks.length > 0
    ? [
        `Failed: ${checks.map((check) => check.name).join(', ')}.`,
        ...checks
          .map((each) => detailOf(each, base))
          .filter((each) => each !== null)
          .slice(0, CHECKS_DETAILED),
        baseChecks ? baseStateOf(baseChecks) : null,
        onMerge(checks) ? mergeInstruction(base) : OUTSIDE_THE_CHANGE,
      ]
        .filter(Boolean)
        .join('\n\n')
    : null;
