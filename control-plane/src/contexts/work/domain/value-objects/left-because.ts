// Why an agent no longer has a question that it had first.
export type LeftBecause =
  // It said that a person should decide.
  | 'passed-on'
  | 'too-late'
  // Its run failed, or none could start.
  | 'run-failed'
  | 'said-nothing'
  | 'paused'
  | 'at-ceiling'
  | 'agent-gone'
  // A person stopped the run of the task or of the agent.
  | 'stopped'
  // No agent may answer it any more, as after the same failure again.
  | 'needs-a-person'
  // Its main chat had read text from outside, so its run could only read and propose.
  | 'may-not-answer';

/** Why it no longer has a question whose run is over, and left it. The first that holds counts. */
export const leftAfterRun = (run: {
  // Spotlight stopped it, and not a person.
  readonly tookTooLong: boolean;
  readonly stopped: boolean;
  // Also when it failed: another run could not answer either.
  readonly mayNotAnswer: boolean;
  // Or it never began, or kept no session.
  readonly failed: boolean;
}): LeftBecause =>
  run.tookTooLong
    ? 'too-late'
    : run.stopped
      ? 'stopped'
      : run.mayNotAnswer
        ? 'may-not-answer'
        : run.failed
          ? 'run-failed'
          : 'said-nothing';
