import {
  GITHUB_UNANSWERED_CLAUSE,
  githubUnansweredFetch,
} from '@runs/application/contracts/github-unanswered-fetch.contract';
import type { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';

const counted = (count: number | null, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

const attemptsOf = (count: number | null): string =>
  counted(count, 'attempt', 'attempts');

const triesOf = (count: number | null): string =>
  counted(count, 'try', 'tries');

const NOT_ALLOWED =
  'The operator of this deployment stopped letting the platform pool use secrets while the run was going on.';

export const runOutcomeText = (outcome: RunOutcome): string | null => {
  if (outcome.stopped) {
    return 'A person stopped the run.';
  }

  switch (outcome.failure?.code) {
    case 'unprovisioned':
      return `No runner was provisioned after ${attemptsOf(outcome.attempts)}. Last failure: ${outcome.detail}`;
    case 'start-gate-unanswered':
      return `No answer came on whether the run may start after ${triesOf(outcome.attempts)}. Last error: ${outcome.detail}`;
    case 'runner-lost':
      return `No runner finished the run after ${attemptsOf(outcome.attempts)}.`;
    case 'unfetched': {
      const who = githubUnansweredFetch(outcome)
        ? GITHUB_UNANSWERED_CLAUSE
        : 'Git could not fetch the repository';

      return outcome.attempts === null
        ? `${who}.`
        : `${who} in ${triesOf(outcome.attempts)}.`;
    }
    case 'timed-out':
      return `Sandbox stopped at the host's time limit. No runner finished the run after ${attemptsOf(outcome.attempts)}.`;
    case 'secrets-not-allowed':
      return outcome.detail === null
        ? NOT_ALLOWED
        : `${NOT_ALLOWED} The harness said: ${outcome.detail}`;
    case undefined:
    case 'cancelled':
    case 'exited':
    case 'usage-limited':
    case 'credential-rejected':
    case 'refused':
    case 'unprepared':
      return outcome.detail;
  }
};
