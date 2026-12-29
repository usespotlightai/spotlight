import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import { RunEnded } from '@runs/domain/events/run-ended.event';
import { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import { RunPaused } from '@runs/domain/events/run-paused.event';
import { RunResumed } from '@runs/domain/events/run-resumed.event';
import { RunStopRequested } from '@runs/domain/events/run-stop-requested.event';
import { RunSuspended } from '@runs/domain/events/run-suspended.event';
import { InvalidRunTransitionError } from '@runs/domain/exceptions/invalid-run-transition.error';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunPolicy } from '@runs/domain/value-objects/run-policy.vo';
import {
  NO_TOOL_CHANGE,
  RunSpec,
} from '@runs/domain/value-objects/run-spec.vo';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-29T09:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

const RUN = RunId.of('run_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const RUNNER = RunnerId.of('runner_1');
const OTHER = RunnerId.of('runner_2');
const CLEAN = RunOutcome.of({ exitCode: ExitCode.of(0), failed: false });
const ASKED = HandoverReport.of({
  handover: Handover.of({ next: 'review', note: 'Which queue?' }),
  session: HarnessSession.of('session_1'),
});
const HEAD = CheckoutHead.of({ path: 'app', commit: 'c'.repeat(40) });
const ASKED_AT_HEAD = HandoverReport.of({
  handover: Handover.of({ next: 'review', note: 'Which queue?' }),
  session: HarnessSession.of('session_1'),
  heads: [HEAD],
});
const quiet = (run: Run): Run => {
  run.pullEvents();
  return run;
};

const claimed = (
  ordering = orderedFor.holdingTurn('task_1', 0),
  owesPullRequest = false,
) =>
  quiet(
    Run.enqueue({
      id: RUN,
      workspaceId: WORKSPACE,
      harness: HarnessId.of('dev'),
      ...ordering,
      spec: RunSpec.of({
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the queue.',
        handover: { options: [], noteLimit: 0, owesPullRequest },
        resume: {},
      }),
    }).claim(claimer(RUNNER), NOW),
  );

const pending = () => claimed().reportTurn(RUNNER, CLEAN, ASKED, NOW);

const kept = () => pending().keep(RunAttempt.of(RUN, 1), NOW);

const events = (run: Run) => [...run.pullEvents()];

const stored = (run: Run) => ({
  ...run,
  ...run.ordered,
  attempt: run.attempt.number,
  suspendedAttempts: run.suspendedAttempts.map((each) => each.number),
  unfetchedAttempts: run.unfetchedAttempts.map((each) => each.number),
  heldAttempts: run.heldAttempts.map((each) => each.number),
  timedOutAttempts: run.timedOutAttempts.map((each) => each.number),
  retryProbeAttempts: run.retryProbeAttempts.map((each) => each.number),
});

describe('the turn of a run that holds it', () => {
  describe('handed over', () => {
    it('suspends at once, leaving its lease, and waits for its requester to decide', () => {
      const run = pending();

      expect(run.state).toBe('suspended');
      expect(run.hasEnded).toBe(false);
      expect(run.claimedBy).toBeNull();
      expect(run.isLeasedBy(RUNNER)).toBe(false);
      expect(run.suspendedAttempts.map((each) => each.number)).toEqual([1]);
      expect(run.turnAt(RunAttempt.of(RUN, 1))?.state).toBe('pending');
      expect(run.turnAt(RunAttempt.of(RUN, 1))?.report.equals(ASKED)).toBe(
        true,
      );
      expect(run.turnAt(RunAttempt.of(RUN, 1))?.reportedBy.equals(RUNNER)).toBe(
        true,
      );
      expect(run.turnAt(RunAttempt.of(RUN, 1))?.suspendedAt).toEqual(NOW);
      expect(run.turnAt(RunAttempt.of(RUN, 2))).toBeNull();
      expect(run.spec.resumesSession).toBe(true);
    });

    it('says only that its runner left it, so its secrets, runner and sandbox are released', () => {
      expect(events(pending())).toEqual([
        new RunSuspended(
          RUN,
          WORKSPACE,
          orderedFor.holdingTurn('task_1', 0).requester,
          RUNNER,
          NOW,
          RunAttempt.of(RUN, 1),
        ),
      ]);
    });

    it('suspends under a stop request too, so the hand-over still goes through its requester', () => {
      const run = claimed()
        .requestStop(NOW)
        .reportTurn(RUNNER, CLEAN, ASKED, later(1_000));

      expect(run.state).toBe('suspended');
      expect(run.stopRequested).toBe(true);
    });

    it('completes, as reported, a turn that failed or was stopped', () => {
      const failed = claimed().reportTurn(
        RUNNER,
        RunOutcome.of({ exitCode: ExitCode.of(1), failed: true }),
        ASKED,
        NOW,
      );
      const [ended] = events(failed);

      expect(failed.state).toBe('failed');
      if (!(ended instanceof RunEnded)) {
        throw new Error('expected the run to have ended');
      }
      expect(ended.reported).toBe(true);
      expect(
        claimed().reportTurn(
          RUNNER,
          RunOutcome.stopped(ExitCode.of(130)),
          ASKED,
          NOW,
        ).state,
      ).toBe('completed');
    });

    it('completes the turn of a run that does not hold it, such as a chat’s', () => {
      const run = claimed(orderedFor.conversing('chat_1')).reportTurn(
        RUNNER,
        CLEAN,
        ASKED,
        NOW,
      );

      expect(run.state).toBe('completed');
      expect(run.turn).toBeNull();
    });

    it('is reported only by the runner that leases it', () => {
      expect(() => claimed().reportTurn(OTHER, CLEAN, ASKED, NOW)).toThrow(
        InvalidRunTransitionError,
      );
      expect(() => pending().reportTurn(RUNNER, CLEAN, ASKED, NOW)).toThrow(
        InvalidRunTransitionError,
      );
    });

    it('lets its runner renew or journal it no more', () => {
      expect(() => pending().renewLease(RUNNER, later(30_000))).toThrow(
        InvalidRunTransitionError,
      );
      expect(() => pending().journalFor(RUNNER)).toThrow(
        InvalidRunTransitionError,
      );
    });
  });

  describe('kept for a person', () => {
    it('waits for the person, marking the pause at the time it handed over', () => {
      const pendingRun = pending();
      pendingRun.pullEvents();
      const run = pendingRun.keep(RunAttempt.of(RUN, 1), NOW);

      expect(run.turnAt(RunAttempt.of(RUN, 1))?.state).toBe('kept');
      expect(events(run)).toEqual([
        new RunPaused(RUN, WORKSPACE, RunAttempt.of(RUN, 1), NOW, false),
      ]);
    });

    it('is kept once, and never for another attempt', () => {
      const run = kept();

      expect(run.keep(RunAttempt.of(RUN, 1), NOW)).toBe(run);
      expect(
        pending().keep(RunAttempt.of(RUN, 2), NOW).turnAt(RunAttempt.of(RUN, 1))
          ?.state,
      ).toBe('pending');
    });

    it('ends stopped when a stop came in while its requester decided', () => {
      const run = pending()
        .requestStop(later(1_000))
        .keep(RunAttempt.of(RUN, 1), NOW);

      expect(run.state).toBe('completed');
      expect(run.outcome?.stopped).toBe(true);
    });
  });

  describe('at the heads its workspace ended at', () => {
    it('keeps the heads its runner reported while it waits', () => {
      const run = claimed().reportTurn(RUNNER, CLEAN, ASKED_AT_HEAD, NOW);

      expect(run.endHeads).toEqual([HEAD]);
    });

    it('keeps them when it resumes, until a later turn reports new ones', () => {
      const run = claimed()
        .reportTurn(RUNNER, CLEAN, ASKED_AT_HEAD, NOW)
        .resumed(RunAttempt.of(RUN, 1), 'messages', [], later(5_000));

      expect(run.state).toBe('queued');
      expect(run.endHeads).toEqual([HEAD]);
      expect(() => Run.rehydrate(stored(run))).not.toThrow();
    });

    it('says which turn told them, also after a later turn tells none', () => {
      const told = claimed().reportTurn(RUNNER, CLEAN, ASKED_AT_HEAD, NOW);

      expect(told.endHeadsAttempt).toBe(1);

      const after = Run.rehydrate({
        ...stored(claimed()),
        attempt: 2,
        endHeads: [HEAD],
        endHeadsAttempt: 1,
      }).reportTurn(RUNNER, CLEAN, ASKED, NOW);

      expect(after.attempt.number).toBe(2);
      expect(after.endHeads).toEqual([HEAD]);
      expect(after.endHeadsAttempt).toBe(1);
    });

    it('tells two reports apart by their heads', () => {
      expect(ASKED.equals(ASKED_AT_HEAD)).toBe(false);
      expect(
        ASKED_AT_HEAD.equals(
          HandoverReport.of({
            handover: Handover.of({ next: 'review', note: 'Which queue?' }),
            session: HarnessSession.of('session_1'),
            heads: [CheckoutHead.of({ path: 'app', commit: 'c'.repeat(40) })],
          }),
        ),
      ).toBe(true);
    });
  });

  describe('resumed', () => {
    it('goes back on the queue as its next attempt when messages came in during the turn', () => {
      const pendingRun = pending();
      pendingRun.pullEvents();
      const run = pendingRun.resumed(
        RunAttempt.of(RUN, 1),
        'messages',
        [],
        later(5_000),
      );

      expect(run.state).toBe('queued');
      expect(run.attempt.number).toBe(2);
      expect(run.turn).toBeNull();
      expect(run.spec.resumesSession).toBe(true);
      expect(events(run)).toEqual([
        new RunResumed(RUN, WORKSPACE),
        new RunPaused(
          RUN,
          WORKSPACE,
          RunAttempt.of(RUN, 1),
          later(5_000),
          true,
        ),
      ]);
    });

    it('goes back on the queue when a person answered the turn it kept, marking no second pause', () => {
      const keptRun = kept();
      keptRun.pullEvents();
      const run = keptRun.resumed(null, 'answered', [], later(60_000));

      expect(run.attempt.number).toBe(2);
      expect(events(run)).toEqual([new RunResumed(RUN, WORKSPACE)]);
    });

    it('goes back on the queue when messages came in after its requester kept the turn, marking no second pause', () => {
      const run = quiet(kept()).resumed(
        RunAttempt.of(RUN, 1),
        'messages',
        [],
        later(60_000),
      );

      expect(run.attempt.number).toBe(2);
      expect(events(run)).toEqual([new RunResumed(RUN, WORKSPACE)]);
    });

    it('marks the pause it never marked when an answer comes before its requester kept it', () => {
      const pendingRun = pending();
      pendingRun.pullEvents();
      const run = pendingRun.resumed(
        RunAttempt.of(RUN, 1),
        'answered',
        [],
        later(60_000),
      );

      expect(run.attempt.number).toBe(2);
      expect(events(run)).toEqual([
        new RunResumed(RUN, WORKSPACE),
        new RunPaused(RUN, WORKSPACE, RunAttempt.of(RUN, 1), NOW, false),
      ]);
    });

    it('is never resumed by an answer that was not to its turn while its requester still decides', () => {
      const run = pending();

      expect(run.resumed(null, 'answered', [], later(1_000))).toBe(run);
    });

    it('is resumed once, never for an older attempt', () => {
      const run = kept().resumed(
        RunAttempt.of(RUN, 1),
        'answered',
        [],
        later(1_000),
      );

      expect(
        run.resumed(RunAttempt.of(RUN, 1), 'answered', [], later(2_000)),
      ).toBe(run);
      expect(run.keep(RunAttempt.of(RUN, 1), NOW)).toBe(run);
      expect(run.finished(RunAttempt.of(RUN, 1))).toBe(run);
    });

    it('wears on its new attempt the harness keys its workspace holds now, or those it wore when its own sandbox variables name them (R11-P2-129)', () => {
      const keys = [SecretName.of('CLAUDE_CODE_OAUTH_TOKEN')];
      const naming = quiet(
        Run.enqueue({
          id: RUN,
          workspaceId: WORKSPACE,
          harness: HarnessId.of('dev'),
          ...orderedFor.holdingTurn('task_1', 0),
          spec: RunSpec.of({
            command: { executable: 'sh', args: [] },
            briefing: 'Fix the queue.',
            handover: { options: [], noteLimit: 0 },
            resume: {},
            sandboxEnv: [
              { variable: 'CLAUDE_CODE_OAUTH_TOKEN', secret: 'DEV_KEY' },
            ],
          }),
        }).claim(claimer(RUNNER), NOW),
      )
        .reportTurn(RUNNER, CLEAN, ASKED, NOW)
        .keep(RunAttempt.of(RUN, 1), NOW);

      const resume = (run: Run) =>
        run.resumed(
          RunAttempt.of(RUN, 1),
          'answered',
          [],
          NOW,
          undefined,
          false,
          keys,
        );

      expect(resume(kept()).injectsSecrets).toBe(true);
      expect(resume(kept()).state).toBe('queued');
      expect(resume(naming).state).toBe('queued');
      expect(resume(naming).spec.harnessKeys).toEqual([]);
    });

    it('owes its pull request on its new attempt until it hears that one was opened', () => {
      const run = claimed(orderedFor.holdingTurn('task_1', 0), true).reportTurn(
        RUNNER,
        CLEAN,
        ASKED,
        NOW,
      );
      const resumed = (...opened: [] | [boolean]) =>
        run.resumed(
          run.attempt,
          'answered',
          [],
          later(1_000),
          NO_TOOL_CHANGE,
          ...opened,
        ).spec.owesPullRequest;

      expect(resumed()).toBe(true);
      expect(resumed(true)).toBe(false);
    });

    it('checks out on its new attempt the repositories its line gained, beside the ones it has', () => {
      const joining = [{ remote: 'spotlight:repository', path: 'config' }];

      expect(
        kept().resumed(RunAttempt.of(RUN, 1), 'answered', joining, NOW).spec
          .checkoutFolders,
      ).toEqual([...pending().spec.checkoutFolders, 'config']);
    });

    it('serves on its new attempt the tools it gained, and says which', () => {
      const resumed = kept().resumed(
        RunAttempt.of(RUN, 1),
        'answered',
        [],
        NOW,
        {
          removed: [],
          added: [
            {
              name: 'sentry.get-issue',
              description: 'Read the Sentry issue.',
              inputs: [],
              approval: null,
            },
          ],
        },
      );

      expect(resumed.spec.enables(Tool.of('sentry.get-issue'))).toBe(true);
      expect(resumed.spec.value.changedTools).toEqual({
        added: ['sentry.get-issue'],
        removed: [],
      });
    });

    it('loses on its new attempt the tools taken away, and says nothing more once a later resume changes none', () => {
      const tool = {
        name: 'sentry.get-issue',
        description: 'Read the Sentry issue.',
        inputs: [],
        approval: null,
      };
      const gained = kept().resumed(
        RunAttempt.of(RUN, 1),
        'answered',
        [],
        NOW,
        {
          removed: [],
          added: [tool],
        },
      );
      const asked = (run: Run) =>
        run
          .claim(claimer(OTHER), later(1_000))
          .reportTurn(OTHER, CLEAN, ASKED, later(2_000))
          .keep(RunAttempt.of(RUN, 2), later(2_000));

      const lost = asked(gained).resumed(
        RunAttempt.of(RUN, 2),
        'answered',
        [],
        later(3_000),
        { removed: [Tool.of('sentry.get-issue')], added: [] },
      );
      const unchanged = asked(gained).resumed(
        RunAttempt.of(RUN, 2),
        'answered',
        [],
        later(3_000),
      );

      expect(lost.spec.enables(Tool.of('sentry.get-issue'))).toBe(false);
      expect(lost.spec.value.changedTools).toEqual({
        added: [],
        removed: ['sentry.get-issue'],
      });
      expect(unchanged.spec.enables(Tool.of('sentry.get-issue'))).toBe(true);
      expect(unchanged.spec.value.changedTools).toBeUndefined();
    });

    it('resumes without the tools it gained when its policy keeps it to itself', () => {
      const keptToItself = claimed({
        ...orderedFor.holdingTurn('task_1', 0),
        policy: RunPolicy.of({
          ...orderedFor.holdingTurn('task_1', 0).policy.parts,
          actsBeyondItself: false,
        }),
      })
        .reportTurn(RUNNER, CLEAN, ASKED, NOW)
        .keep(RunAttempt.of(RUN, 1), NOW);

      const resumed = keptToItself.resumed(
        RunAttempt.of(RUN, 1),
        'answered',
        [],
        NOW,
        {
          removed: [],
          added: [
            {
              name: 'sentry.get-issue',
              description: 'Read the Sentry issue.',
              inputs: [],
              approval: null,
            },
          ],
        },
      );

      expect(resumed.state).toBe('queued');
      expect(resumed.spec.enables(Tool.of('sentry.get-issue'))).toBe(false);
    });

    it('is claimed by a runner on its new attempt', () => {
      const run = kept()
        .resumed(RunAttempt.of(RUN, 1), 'answered', [], NOW)
        .claim(claimer(OTHER), later(120_000));

      expect(run.journalFor(OTHER)).toEqual(RunAttempt.of(RUN, 2));
    });

    it('ends stopped instead when a stop came in during the turn', () => {
      const run = pending()
        .requestStop(later(1_000))
        .resumed(RunAttempt.of(RUN, 1), 'messages', [], later(2_000));

      expect(run.state).toBe('completed');
      expect(run.outcome?.stopped).toBe(true);
    });

    it('does not count waiting for a person against the attempts a lost runner is given', () => {
      let run = kept().resumed(RunAttempt.of(RUN, 1), 'answered', [], NOW);

      for (let times = 0; times < 2; times++) {
        run = run
          .claim(claimer(RUNNER), NOW)
          .reportTurn(RUNNER, CLEAN, ASKED, NOW)
          .keep(run.attempt, NOW)
          .resumed(null, 'answered', [], NOW);
      }

      const lost = run.claim(claimer(RUNNER), NOW);

      expect(lost.expireLease(leaseEndOf(lost)).state).toBe('queued');
    });
  });

  describe('finished', () => {
    it('completes as it reported, ended when it handed over, telling nothing more', () => {
      const pendingRun = pending();
      pendingRun.pullEvents();
      const run = pendingRun.finished(RunAttempt.of(RUN, 1));
      const [ended] = events(run);

      expect(run.state).toBe('completed');
      expect(run.outcome).toEqual(CLEAN);
      expect(run.endedAt).toEqual(NOW);
      expect(run.turn).toBeNull();
      expect(ended).toEqual(
        new RunEnded(
          RUN,
          WORKSPACE,
          orderedFor.holdingTurn('task_1', 0).requester,
          CLEAN,
          RUNNER,
          null,
          null,
          RunAttempt.of(RUN, 1),
          false,
          false,
          false,
          NOW,
          'turn',
        ),
      );
    });

    it('completes as reported though a stop came in during the turn', () => {
      const run = pending()
        .requestStop(later(1_000))
        .finished(RunAttempt.of(RUN, 1));

      expect(run.state).toBe('completed');
      expect(run.outcome?.stopped).toBe(false);
    });

    it('finishes only the turn of its attempt', () => {
      const run = pending();

      expect(run.finished(RunAttempt.of(RUN, 2))).toBe(run);
    });
  });

  describe('stopped', () => {
    it('only records the stop request while its requester decides, so the hand-over is not dropped', () => {
      const pendingRun = pending();
      pendingRun.pullEvents();
      const run = pendingRun.requestStop(later(1_000));

      expect(run.state).toBe('suspended');
      expect(run.stopRequested).toBe(true);
      expect(events(run)).toEqual([new RunStopRequested(RUN, WORKSPACE)]);
      expect(run.requestStop(later(2_000))).toBe(run);
    });

    it('ends stopped at once when it waits for a person', () => {
      const run = kept().requestStop(later(1_000));

      expect(run.state).toBe('completed');
      expect(run.outcome?.stopped).toBe(true);
      expect(events(run).pop()).toBeInstanceOf(RunEnded);
    });
  });

  describe('cancelled by its task', () => {
    it('ends as its turn ended, pending or kept', () => {
      for (const suspended of [pending(), kept()]) {
        const { run: ended, was } = suspended.cancel('Task moved on.', NOW);

        expect(was).toBe('suspended');
        expect(ended.endedAt).toEqual(NOW);

        expect(ended.state).toBe('completed');
        expect(ended.outcome).toEqual(CLEAN);
        expect(ended.turn).toBeNull();
        expect(events(ended).pop()).toBeInstanceOf(RunEnded);
      }
    });
  });

  it('says how many runners it lost, not how many attempts it made, when it is exhausted', () => {
    let run = kept().resumed(RunAttempt.of(RUN, 1), 'answered', [], NOW);

    for (let lost = 0; lost < 3; lost++) {
      run.pullEvents();
      const reclaimed = run.claim(claimer(RUNNER), NOW);
      run = reclaimed.expireLease(leaseEndOf(reclaimed));
    }

    const exhausted = run
      .pullEvents()
      .find((each) => each instanceof RunExhausted);
    if (exhausted === undefined) {
      throw new Error('expected the run to be exhausted');
    }

    expect(run.state).toBe('failed');
    expect(exhausted.attempt.number).toBe(4);
    expect(exhausted.expiredLeases).toBe(3);
    expect(exhausted.started).toBe(true);
  });

  it('reads back as stored, pending or kept', () => {
    expect(
      Run.rehydrate(stored(pending())).turnAt(RunAttempt.of(RUN, 1))?.state,
    ).toBe('pending');
    expect(
      Run.rehydrate(stored(kept())).turnAt(RunAttempt.of(RUN, 1))?.state,
    ).toBe('kept');
  });
});

describe('the archive of a run’s turn', () => {
  it('is in its turn only while its current attempt holds the lease', () => {
    expect(claimed().attemptInTurn(1)).toEqual(RunAttempt.of(RUN, 1));
    expect(claimed().attemptInTurn(2)).toBeNull();
    expect(pending().attemptInTurn(1)).toBeNull();
  });

  it('journals after the turn under an attempt that reported it, never one in its turn or queued', () => {
    const resumed = pending().resumed(
      RunAttempt.of(RUN, 1),
      'messages',
      [],
      later(5_000),
    );

    expect(() => claimed().journalAfterTurnOf(1)).toThrow(
      InvalidRunTransitionError,
    );
    expect(pending().journalAfterTurnOf(1)).toEqual(RunAttempt.of(RUN, 1));
    expect(resumed.journalAfterTurnOf(1)).toEqual(RunAttempt.of(RUN, 1));
    expect(() => resumed.journalAfterTurnOf(2)).toThrow(
      InvalidRunTransitionError,
    );
    expect(resumed.journalAfterTurnOf(3)).toBeNull();
    expect(resumed.journalAfterTurnOf(0)).toBeNull();
    expect(resumed.journalAfterTurnOf(1.5)).toBeNull();
  });
});
