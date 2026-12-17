export const RUN_EVIDENCE = Symbol('RUN_EVIDENCE');

export interface EvidencedStep {
  readonly index: number;
  readonly kind: string;
  readonly tool: string | null;
  readonly text: string;
  readonly input: string | null;
  readonly output: string | null;
}

export interface EvidencedHunk {
  readonly id: string;
  readonly path: string;
  readonly index: number;
  readonly header: string;
  readonly lines: readonly string[];
}

/** Where a run handed its task: to a person, to the station named (null where nothing names it now), or on to the end of its line. */
type EvidencedHandedTo =
  | { readonly kind: 'person' }
  | { readonly kind: 'station'; readonly name: string | null }
  | { readonly kind: 'onward' };

/** The note a run left on its task when it handed it over, and where it handed it. */
export interface EvidencedHandover {
  readonly note: string;
  readonly to: EvidencedHandedTo;
}

/** Round 2 and on of a task at a station: what was said on the task since the station last handed it over. */
export interface EvidencedStationRound {
  readonly round: number;
  readonly asks: readonly string[];
}

export interface EvidencedRun {
  readonly runId: string;
  readonly taskId: string;
  readonly title: string;
  readonly description: string | null;
  /** The task's branch and the branch it starts from, where known. */
  readonly branch: string | null;
  readonly base: string | null;
  readonly steps: readonly EvidencedStep[];
  readonly hunks: readonly EvidencedHunk[];
  /** The tools of the station that its trial left out, so that the run could not call them. */
  readonly blockedTools: readonly string[];
  /** A trial's run, which replayed the task in a sandbox; false for a run on the task itself. */
  readonly trial: boolean;
  /** The handover the run made on its task; null for a trial, whose handover never reached the task, or a run that made none. */
  readonly handover: EvidencedHandover | null;
  /** Whether the run made a change of its own: a commit, or a file it edited in its checkouts; null where unknown. */
  readonly ownChange: boolean | null;
  /** The round of the task at the station the run (or a trial's original) was ordered for; null for its first. */
  readonly stationRound: EvidencedStationRound | null;
}

export interface RunEvidencePort {
  of(runId: string): Promise<EvidencedRun | null>;

  /** Whether the run made a change of its own, as `EvidencedRun.ownChange` says; null for a run not found. */
  ownChangeOf(runId: string): Promise<boolean | null>;
}
