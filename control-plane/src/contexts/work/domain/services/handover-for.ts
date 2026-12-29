import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import {
  type UnbackedClaim,
  unbackedNotice,
} from '@work/domain/services/claimed-checks';
import type { Handover } from '@work/domain/value-objects/handover.vo';
import type { PassDenial } from '@work/domain/value-objects/line-denial';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { PullRequestChecks } from '@work/domain/value-objects/pull-request-checks.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import type { RunResult } from '@work/domain/value-objects/run-result.vo';
import type { SpotlightQuestion } from '@work/domain/value-objects/spotlight-question';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';

const bodyOf = (handover: Handover, fallback: string) =>
  TaskNoteBody.of(handover.note === '' ? fallback : handover.note);

const ownWords = (handover: Handover): TaskNoteBody | null =>
  handover.note === '' ? null : TaskNoteBody.of(handover.note);

// A person looks before the task goes where the run said: they read why, then what the run wrote, then what Spotlight found under that.
const keptOpen = (
  noted: Pick<
    ResolvedHandover,
    'account' | 'attachments' | 'notice' | 'stopped'
  >,
  because: string,
  // Null where a person stopped the run and nothing else is wrong.
  raisedFor: SpotlightQuestion | null,
  suggestsClosing = false,
): ResolvedHandover => {
  const kept = ResolvedHandover.withNotice(
    ResolvedHandover.review(
      TaskNoteBody.of(
        noted.account
          ? `${because}\n\nThe run's note:\n\n${noted.account.value}`
          : because,
      ),
      noted.account,
      noted.attachments,
      suggestsClosing,
      raisedFor,
    ),
    noted.notice ?? null,
  );

  return noted.stopped ? ResolvedHandover.stoppedByAPerson(kept) : kept;
};

const ownNote = (handover: Handover) => ({
  account: ownWords(handover),
  attachments: handover.attachments,
});

/** A person who stops the run wants the task to stay where it is, so it waits for them to send it on. One that is done stays too, once `finishing` found nothing else to look at first. */
const stayingWhereStopped = (
  resolved: ResolvedHandover,
  handover: Handover,
  line: LineMap | null,
): ResolvedHandover => {
  if (resolved.kind !== 'pass') {
    return resolved;
  }

  const next = line?.stationAt(resolved.stationId)?.name.value ?? handover.next;

  return keptOpen(
    ownNote(handover),
    `The run handed over the task to ${next}. A person stopped the run, so the task did not move on. Move the task to ${next}, or answer it to have the station continue.`,
    null,
  );
};

const UNROUTED =
  'The run finished without saying where the task should go next.';

const refused = (
  station: StationName | null,
  because: string | null,
): ResolvedHandover => {
  const why = because?.trim() ?? '';
  const didNotStart = `${station?.value ?? 'The run'} didn’t start.`;

  return ResolvedHandover.failed(
    TaskNoteBody.of(
      why === ''
        ? `${didNotStart} Answer the task to start it again.`
        : `${didNotStart} ${why} Then answer the task to start it again.`,
    ),
    TaskFailure.fromRun('refused'),
    TaskNoteBody.of(why === '' ? didNotStart : `${didNotStart} ${why}`),
  );
};

const DENIALS: Record<PassDenial, (key: string) => string> = {
  'already-there': (key) =>
    `The run requested station "${key}". The task is already there.`,
  'nothing-runs': (key) =>
    `The run requested station "${key}". Nothing runs there to take up the task.`,
  'no-route': (key) =>
    `The run requested station "${key}". Work does not pass there from the task’s station.`,
};

interface EndedRun {
  outcome: RunResult;
  handover: Handover | null;
  line: LineMap | null;
  currentStation: StationId;
  lastWords?: string | null;
  /** What the run's note or last words claim that its own commands or the task's pull requests do not back. */
  unbacked?: readonly UnbackedClaim[];
  /** A person asked the run to stop, though it had handed over or failed by then. */
  stopRequested?: boolean;
}

/** What a run that no stop cut short comes to. */
const endedAs = (input: EndedRun): ResolvedHandover => {
  if (input.handover && !input.outcome.failed) {
    const { handover, line, currentStation } = input;
    const resolved = HandoverFor.resolve(handover, line, currentStation);

    return ResolvedHandover.withNotice(
      input.stopRequested
        ? stayingWhereStopped(resolved, handover, line)
        : resolved,
      unbackedNotice(input.unbacked ?? []),
    );
  }

  const ended = HandoverFor.outcome(
    input.outcome,
    input.lastWords ?? null,
    input.line?.stationAt(input.currentStation)?.name ?? null,
  );

  return input.outcome.failed
    ? ended
    : ResolvedHandover.withNotice(ended, unbackedNotice(input.unbacked ?? []));
};

export const HandoverFor = {
  after(input: EndedRun): ResolvedHandover {
    if (input.outcome.stopped) {
      return HandoverFor.stopped();
    }

    const handed = endedAs(input);

    return input.stopRequested
      ? ResolvedHandover.stoppedByAPerson(handed)
      : handed;
  },

  resolve(
    handover: Handover,
    line: LineMap | null,
    currentStation: StationId,
  ): ResolvedHandover {
    if (handover.requestsReview()) {
      const toAPerson = handover.asksAPersonItself()
        ? ResolvedHandover.asked
        : ResolvedHandover.review;

      return toAPerson(
        bodyOf(handover, 'The run asked for someone to look at this.'),
        ownWords(handover),
        handover.attachments,
        handover.suggestsClosing(),
      );
    }

    const noted = ownNote(handover);

    if (handover.isDone()) {
      return line?.endsAt(currentStation)
        ? ResolvedHandover.done(
            bodyOf(handover, 'The work is done.'),
            noted.account,
            noted.attachments,
          )
        : keptOpen(
            noted,
            'The run handed over the task as done. The task is not at the end of its line.',
            'not-followed',
          );
    }

    const named = line?.stations.find((each) => handover.names(each.key));

    if (!line || !named) {
      return keptOpen(
        noted,
        `The run requested station "${handover.next}". This line has no such station.`,
        'not-followed',
      );
    }

    const denial = line.passDenial(currentStation, named);

    if (denial) {
      return keptOpen(noted, DENIALS[denial](named.key.value), 'not-followed');
    }

    return ResolvedHandover.pass(
      named.id,
      bodyOf(handover, `Passed on to ${named.name.value}.`),
      handover.attachments,
    );
  },

  outcome(
    outcome: RunResult | null,
    lastWords: string | null = null,
    station: StationName | null = null,
  ): ResolvedHandover {
    if (!outcome) {
      const unreported = TaskNoteBody.of(
        'The run ended without reporting an outcome.',
      );

      return ResolvedHandover.review(
        unreported,
        unreported,
        [],
        false,
        'no-hand-over',
      );
    }

    if (outcome.refused) {
      return refused(station, outcome.message);
    }

    if (outcome.failure?.code === 'unfetched') {
      return ResolvedHandover.failed(
        TaskNoteBody.of(
          outcome.githubUnanswered
            ? 'Spotlight could not reach GitHub; answer the task to try again.'
            : 'Git kept failing to fetch the repository; answer the task to try again.',
        ),
        TaskFailure.fromRun(outcome.failure.code),
      );
    }

    if (outcome.failure?.code === 'credential-rejected') {
      return ResolvedHandover.failed(
        TaskNoteBody.of(
          'The model provider rejected the runner’s credential; fix it, then answer the task to try again.',
        ),
        TaskFailure.fromRun(outcome.failure.code),
      );
    }

    if (outcome.failure?.code === 'secrets-not-allowed') {
      return ResolvedHandover.failed(
        TaskNoteBody.of(
          'The operator of this deployment stopped letting the platform pool use secrets while the run was going on; answer the task to try again.',
        ),
        TaskFailure.fromRun(outcome.failure.code),
      );
    }

    if (outcome.failure?.code === 'usage-limited') {
      return ResolvedHandover.failed(
        TaskNoteBody.of(
          'The usage limit kept stopping the run; answer the task to try again.',
        ),
        TaskFailure.fromRun(outcome.failure.code),
      );
    }

    if (outcome.failure) {
      return ResolvedHandover.failed(
        TaskNoteBody.of(
          nonEmpty(outcome.message)
            ? `The run failed: ${outcome.message}`
            : `The run failed. Exit code: ${outcome.exitCode}`,
        ),
        TaskFailure.fromRun(outcome.failure.code),
      );
    }

    if (lastWords !== null && lastWords.trim() !== '') {
      const said = TaskNoteBody.of(lastWords);

      return ResolvedHandover.review(
        TaskNoteBody.of(`${UNROUTED}\n\n${said.value}`),
        said,
        [],
        false,
        'no-hand-over',
      );
    }

    return ResolvedHandover.review(
      TaskNoteBody.of(UNROUTED),
      null,
      [],
      false,
      'no-hand-over',
    );
  },

  /** A station that opens pull requests does not finish a task that has none: its run forgot to open it. A person driving the run decides for themselves. */
  unopened(
    handover: ResolvedHandover,
    at: {
      readonly station: Station | null;
      readonly pullRequests: readonly PullRequestUrl[];
      readonly drivenByAPerson: boolean;
    },
  ): ResolvedHandover {
    const { station } = at;

    if (
      handover.kind !== 'done' ||
      !station?.opensPullRequests ||
      at.pullRequests.length > 0 ||
      at.drivenByAPerson
    ) {
      return handover;
    }

    return keptOpen(
      handover,
      `The run handed over the task as done without opening a pull request, so the task did not finish. Answer the task to have ${station.name.value} open one, or close it if nothing needs to land.`,
      'no-pull-request',
      true,
    );
  },

  finishing(
    handover: ResolvedHandover,
    abandoned: readonly PullRequestUrl[],
    checks: readonly PullRequestChecks[],
    unread: readonly PullRequestUrl[] = [],
  ): ResolvedHandover {
    if (handover.kind !== 'done') {
      return handover;
    }

    if (abandoned.length === 0) {
      const checked = HandoverFor.checked(handover, checks, unread);

      return checked.kind === 'done' && checked.stopped
        ? keptOpen(
            checked,
            'The run handed over the task as done. A person stopped the run, so the task did not finish. Close the task if nothing is left to do, or answer it to have the station continue.',
            null,
            true,
          )
        : checked;
    }

    const named = abandoned.map((each) => each.value).join(', ');
    const closed =
      abandoned.length === 1
        ? `Its pull request ${named} was closed without merging`
        : `Its pull requests ${named} were closed without merging`;

    return keptOpen(
      handover,
      `The run handed over the task as done. ${closed}, and no open or merged pull request took its place, so the task did not finish. Reopen the pull request, or answer the task to have the station open a new one.`,
      'closed-pull-request',
    );
  },

  /** A task does not finish while checks fail on the head of one of its pull requests, or could not be read there: a person looks first. */
  checked(
    handover: ResolvedHandover,
    checks: readonly PullRequestChecks[],
    unread: readonly PullRequestUrl[] = [],
  ): ResolvedHandover {
    const failing = checks.filter((each) => each.failing);

    if (handover.kind !== 'done') {
      return handover;
    }

    if (failing.length === 0 && unread.length > 0) {
      const named = unread.map((each) => each.value).join(', ');
      const where =
        unread.length === 1
          ? `the head of its pull request ${named}`
          : `the heads of its pull requests ${named}`;

      return keptOpen(
        handover,
        `The run handed over the task as done. Spotlight could not read the checks on ${where}, so the task did not finish. Look at the checks on GitHub: if they pass, close the task; otherwise answer it to have the station fix them.`,
        'unread-checks',
        true,
      );
    }

    if (failing.length === 0) {
      return handover;
    }

    const named = failing
      .map((each) =>
        each.failed.length > 0
          ? `${each.pullRequest.value} (${each.failed.join(', ')})`
          : each.pullRequest.value,
      )
      .join(', ');
    const red =
      failing.length === 1
        ? `Checks fail on the head of its pull request ${named}`
        : `Checks fail on the heads of its pull requests ${named}`;

    return keptOpen(
      handover,
      `The run handed over the task as done. ${red}, so the task did not finish. If the failure is outside the change, for example a flaky test, re-run the checks. Otherwise answer the task to have the station fix it.`,
      'failing-checks',
    );
  },

  exhausted(attempts: number, failure: RunFailureCode): ResolvedHandover {
    return ResolvedHandover.failed(
      TaskNoteBody.of(
        `The run did not finish after ${attempts} attempts. Spotlight does not try it again.`,
      ),
      TaskFailure.fromRun(failure),
    );
  },

  stopped(): ResolvedHandover {
    return ResolvedHandover.stoppedByAPerson(
      ResolvedHandover.review(
        TaskNoteBody.of('A person stopped the run. The task is back with you.'),
        TaskNoteBody.of('A person stopped the run.'),
      ),
    );
  },
};
