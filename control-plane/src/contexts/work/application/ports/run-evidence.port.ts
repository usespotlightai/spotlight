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
}

export interface RunEvidencePort {
  of(runId: string): Promise<EvidencedRun | null>;
}
