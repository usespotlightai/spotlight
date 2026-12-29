import type {
  TaskResult,
  TaskRow,
  TaskSide,
} from '@replays/application/dto/task-rows.dto';
import type { EntryComparison } from '@replays/domain/services/replay-results';
import {
  type CheckSkip,
  RESULT_LOST,
} from '@replays/domain/value-objects/check-skip';
import type { Unjudged } from '@replays/domain/value-objects/entry-judging.vo';
import type {
  EntryReason,
  EntryReasonCode,
} from '@replays/domain/value-objects/entry-reason';
import {
  type EntryOutcome,
  endedBeforeItRan,
} from '@replays/domain/value-objects/replay-outcome.vo';
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';

const MAX_REASON = 200;

const REASONS: Readonly<Record<EntryReasonCode, string>> = {
  unreplayable: 'Spotlight could not replay or start the run',
  'not-run': 'The run did not start',
  'run-failed': 'The run failed',
  'run-stopped': 'The replay stopped before the run finished',
  'asked-a-person': 'The run asked a person, and a replay cannot answer',
  'check-failed': 'Checks failed',
  'check-skipped': 'Checks could not run',
  'change-not-generated': 'Spotlight could not make the change',
  'no-change': 'The run changed no files for the checks',
  'no-change-stack': 'The change did not get to Spotlight',
  'change-unknown': 'Spotlight could not read what the run changed',
  judged: 'Judge passed it',
  'judge-failed': 'Judge failed it',
  unjudged: 'Judge could not judge it',
};

const UNREPLAYABLE: Readonly<Record<UnreplayableReason, string>> = {
  'unknown-run': 'the run does not exist',
  'not-a-task-run': 'the run has no task',
  'task-gone': 'the task was deleted',
  'still-running': 'the run has not ended',
  'no-starting-point': 'the run recorded no starting point',
  'no-briefing': 'the task briefing was not kept',
  'archive-gone': 'the starting working copy is gone',
  'attachments-gone': 'the briefing files are gone',
  'answer-gone': 'the answer is gone',
  'asked-a-person': 'the run went on with a person’s answer',
  'repository-gone': 'the repository is not on the line',
  'repository-missing': 'the run did not have a repository of the line',
  'not-at-the-station': 'the run was not at this station',
  'candidate-unfit': 'the candidate cannot run it',
  'cannot-start': 'the run could not start',
  unchecked: 'Spotlight could not check it',
  cancelled: 'the run did not start',
  'dispatch-failed': 'the run did not start after several tries',
};

const FAILURES: Readonly<Record<RunFailureCode, string>> = {
  exited: 'the agent stopped with an error',
  'usage-limited': 'the runner hit its model usage limit',
  'credential-rejected': 'the model provider rejected the runner’s credential',
  'secrets-not-allowed':
    'the operator stopped letting the platform pool use secrets',
  unprepared: 'the run failed before the agent started',
  unfetched: 'git could not fetch the repository',
  refused: 'the config is not allowed in a replay',
  unprovisioned: 'no runner was available',
  'start-gate-unanswered': 'start gates did not answer',
  'runner-lost': 'Spotlight lost the runner',
  'timed-out': 'the run went over the time limit of the host',
  cancelled: 'the run was cancelled before a runner claimed it',
  superseded: 'a newer run replaced it',
};

export const CHECK_SKIPS: Readonly<Record<CheckSkip, string>> = {
  'no-base': 'the starting commit is missing',
  'no-checkout': 'the checkout is missing',
  'checkout-failed': 'the checkout failed',
  'setup-failed': 'the repository setup failed',
  'working-copy-failed': 'the runner could not open a working copy',
  'out-of-time': 'the checks ran out of time',
  'no-image': 'the check image is missing',
  'provision-failed': 'no runner was available for the check',
  'queue-timeout': 'no runner claimed the check in time',
  'content-left-out': 'the check ran without some binary files',
  'secret-redacted': 'the change contains a removed secret value',
  skipped: 'the checks were skipped',
  'not-generated': 'the change was not made',
  'no-check-asked': 'the candidate has no check command',
  'result-lost': 'Spotlight lost the result of the checks',
};

const UNJUDGED: Readonly<Record<Unjudged, string>> = {
  unavailable: 'no judge model was available',
  'no-reference': 'the task has no accepted change to compare with',
  'unlike-pair':
    'one replay changed files and the other changed none, so the judge cannot compare them',
  'no-evidence': 'there was nothing to judge',
  'request-failed': 'the judge request failed',
  'insufficient-credits': 'the judge model account has no credits',
  unreadable: 'the answer of the judge could not be read',
  ungrounded: 'the judge cited nothing that the run did',
  errored: 'judging failed',
  interrupted: 'judging was interrupted',
  'stopped-before-judging': 'the replay stopped before judging',
  'judge-changed': "the team's judge changed before this run was judged",
};

const FALLBACKS: Readonly<Record<TaskResult, string>> = {
  succeeded: 'Checks passed.',
  failed: 'The run failed.',
  mixed: 'The repeats did not agree.',
  unscored: 'Nothing scored the run.',
  pending: 'The replay has not finished.',
  absent: 'Not replayed.',
};

const ENDED_BEFORE = 'The replay ended before it ran this task.';

const lookup = (
  table: Readonly<Record<string, string>>,
  code: string,
): string => (code in table ? table[code] : code);

const detailOf = (reason: EntryReason): string | null => {
  const { detail } = reason;

  if (!nonEmpty(detail)) {
    return null;
  }

  switch (reason.code) {
    case 'unreplayable':
    case 'not-run':
      return lookup(UNREPLAYABLE, detail);
    case 'run-failed':
      return lookup(FAILURES, detail);
    case 'check-skipped':
    case 'change-not-generated':
      return lookup(CHECK_SKIPS, detail);
    case 'unjudged':
      return lookup(UNJUDGED, detail);
    case 'asked-a-person':
    case 'check-failed':
    case 'judge-failed':
    case 'judged':
    case 'no-change':
    case 'no-change-stack':
    case 'change-unknown':
    case 'run-stopped':
      return detail;
  }
};

const oneLine = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();

  return flat.length > MAX_REASON
    ? `${startOf(flat, MAX_REASON - 1).trimEnd()}…`
    : flat;
};

const sentenceOf = (reason: EntryReason): string => {
  // These checks ran, so nothing says they could not.
  if (reason.code === 'check-skipped' && reason.detail === RESULT_LOST) {
    return `${CHECK_SKIPS[RESULT_LOST]}.`;
  }

  const detail = detailOf(reason);
  const text = nonEmpty(detail)
    ? `${REASONS[reason.code]}: ${detail}`
    : REASONS[reason.code];

  return oneLine(/[.!?…]$/.test(text) ? text : `${text}.`);
};

const resultOf = (
  repeats: readonly EntryOutcome[],
  success: number | null,
): TaskResult => {
  if (repeats.length === 0) {
    return 'absent';
  }
  if (repeats.some((each) => !each.concluded)) {
    return 'pending';
  }
  if (success === null) {
    return 'unscored';
  }
  if (success === 1) {
    return 'succeeded';
  }

  return success === 0 ? 'failed' : 'mixed';
};

const SHOWN_REPEAT: Readonly<
  Record<TaskResult, (entry: EntryOutcome) => boolean>
> = {
  succeeded: (entry) => entry.succeeded === true,
  failed: (entry) => entry.succeeded === false,
  mixed: (entry) => entry.succeeded === false,
  unscored: (entry) => entry.succeeded === null,
  pending: (entry) => entry.reasons.length > 0,
  absent: () => false,
};

const sideOf = (
  repeats: readonly EntryOutcome[],
  success: number | null,
): TaskSide => {
  if (repeats.length > 0 && repeats.every(endedBeforeItRan)) {
    return { result: 'absent', successRate: null, reason: ENDED_BEFORE };
  }

  const result = resultOf(repeats, success);
  const reason = firstOf(
    result === 'pending'
      ? []
      : (repeats.find(SHOWN_REPEAT[result])?.reasons ?? []),
  );

  return {
    result,
    successRate: success,
    reason: reason ? sentenceOf(reason) : FALLBACKS[result],
  };
};

const lost = (each: EntryComparison): boolean =>
  each.candidateSuccess !== null &&
  each.baselineSuccess !== null &&
  each.candidateSuccess < each.baselineSuccess;

const rankRows = (
  comparisons: readonly EntryComparison[],
): readonly EntryComparison[] =>
  [...comparisons].sort(
    (one, other) =>
      Number(other.regressed) - Number(one.regressed) ||
      Number(lost(other)) - Number(lost(one)) ||
      one.position - other.position,
  );

export const taskRowsOf = (
  comparisons: readonly EntryComparison[],
  titles: ReadonlyMap<string, string | null>,
): readonly TaskRow[] =>
  rankRows(comparisons).map((each) => ({
    taskId: each.taskId,
    originalRunId: each.original,
    title: titles.get(each.original) ?? null,
    regressed: each.regressed,
    live: sideOf(each.baseline, each.baselineSuccess),
    candidate: sideOf(each.candidate, each.candidateSuccess),
  }));
