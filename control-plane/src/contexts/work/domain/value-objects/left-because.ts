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
  | 'needs-a-person';
