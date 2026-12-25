import { runOutcomeText } from '@runs/application/rendering/run-outcome.text';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { describe, expect, it } from 'vitest';

describe('runOutcomeText', () => {
  it.each([
    [
      RunOutcome.unprovisioned({ description: 'http-error: no' }, 5),
      'No runner was provisioned after 5 attempts. Last failure: http-error: no',
    ],
    [
      RunOutcome.unanswered('connect refused', 6),
      'No answer came on whether the run may start after 6 tries. Last error: connect refused',
    ],
    [
      RunOutcome.unprovisioned({ description: 'declined: no room' }, 1),
      'No runner was provisioned after 1 attempt. Last failure: declined: no room',
    ],
    [
      RunOutcome.unanswered('connect refused', 1),
      'No answer came on whether the run may start after 1 try. Last error: connect refused',
    ],
    [RunOutcome.lost(3), 'No runner finished the run after 3 attempts.'],
    [RunOutcome.lost(1), 'No runner finished the run after 1 attempt.'],
    [
      RunOutcome.timedOut(3),
      "Sandbox stopped at the host's time limit. No runner finished the run after 3 attempts.",
    ],
    [RunOutcome.stopped(ExitCode.clean()), 'A person stopped the run.'],
    [RunOutcome.cancelled('The task moved on.'), 'The task moved on.'],
    [
      RunOutcome.refused([
        { description: 'The line has no repository yet.' },
        { description: 'Secret A has no value yet.' },
      ]),
      'The line has no repository yet. Secret A has no value yet.',
    ],
    [
      RunOutcome.of({
        exitCode: ExitCode.of(1),
        failed: true,
        detail: ' It exited. ',
      }),
      'It exited.',
    ],
    [
      RunOutcome.of({
        exitCode: ExitCode.notRun(),
        failed: true,
        setupFailed: true,
        unfetched: true,
        detail: 'fatal: The requested URL returned error: 403',
      }).after(4),
      'Git could not fetch the repository in 4 tries.',
    ],
    [
      RunOutcome.of({
        exitCode: ExitCode.notRun(),
        failed: true,
        setupFailed: true,
        unfetched: true,
        detail:
          "git fetch in qa-tidepool: exit status 128: remote: Spotlight could not reach GitHub.\nfatal: unable to access 'http://control-plane:3000/api/git/run_1/qa-tidepool/': The requested URL returned error: 502",
      }).after(4),
      'Spotlight could not reach GitHub in 4 tries.',
    ],
    [RunOutcome.of({ exitCode: ExitCode.clean(), failed: false }), null],
  ])('words %o from its code and facts', (outcome, text) => {
    expect(runOutcomeText(outcome)).toBe(text);
  });

  it('says that the operator took the permission away before what the harness said', () => {
    const notAllowed = (detail: string | null) =>
      runOutcomeText(
        RunOutcome.of({
          exitCode: ExitCode.of(1),
          failed: true,
          secretsNotAllowed: true,
          detail,
        }),
      );

    expect(notAllowed('Failed to authenticate.')).toBe(
      'The operator of this deployment stopped letting the platform pool use secrets while the run was going on. The harness said: Failed to authenticate.',
    );
    expect(notAllowed(null)).toBe(
      'The operator of this deployment stopped letting the platform pool use secrets while the run was going on.',
    );
  });
});
