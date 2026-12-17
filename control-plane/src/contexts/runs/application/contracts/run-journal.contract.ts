type StepKind =
  | 'message'
  | 'thought'
  | 'tool'
  | 'planned'
  | 'hook'
  | 'subagent'
  | 'waited'
  | 'lost'
  | 'reminded'
  | 'turn';

interface SpentCost {
  readonly amount: number;
  readonly currency: string;
}

export type EgressEnforcement = 'enforced' | 'not-enforced';

export interface StepLocation {
  readonly path: string;
  readonly line: number | null;
}

export interface StepChange {
  readonly path: string | null;
  readonly before: string;
  readonly after: string;
}

export interface JournalStep {
  readonly kind: StepKind;
  readonly text: string;
  readonly status: string | null;
  readonly tool: string | null;
  readonly detail: string | null;
  readonly ms: number;
  readonly startedAt: Date;
  readonly locations: readonly StepLocation[];
  readonly input: string | null;
  readonly output: string | null;
  readonly change: StepChange | null;
}

export type RunSpendFacts =
  | {
      readonly known: true;
      readonly totalCost: SpentCost | null;
      readonly meteredCost: SpentCost | null;
    }
  | { readonly known: false };

interface RunSpent {
  readonly used: number;
  readonly size: number;
  readonly cost: SpentCost | null;
}

export interface RunMarks {
  readonly startedAt: Date | null;
  readonly readyAt: Date | null;
  readonly firstAgentUpdateAt: Date | null;
  readonly lastAgentUpdateAt: Date | null;
  readonly agentStoppedAt: Date | null;
  readonly endedAt: Date | null;
}

export interface SpanAttribute {
  readonly name: string;
  readonly value: string;
}

export interface RunSpan {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly startedAt: Date;
  readonly ms: number;
  readonly failed: boolean;
  readonly attributes: readonly SpanAttribute[];
}

type AgentActivity = 'working' | 'needs-action' | 'waiting-for-background';

export type BackgroundKind = 'command' | 'monitor' | 'subagent' | 'other';

interface BackgroundTask {
  readonly id: string;
  readonly kind: BackgroundKind;
  readonly description: string;
}

export interface NumberedJournalStep {
  readonly index: number;
  readonly step: JournalStep;
}

export interface CheckoutDiff {
  readonly path: string;
  readonly diff: string;
  readonly changedLines: number;
  /** Whether the run left the checkout other than the commit it began on, a rebase onto its base left out; null where the runner could not tell, or predates telling. */
  readonly changedSinceStart: boolean | null;
}

export interface RunJournal {
  readonly runId: string;
  readonly attempt: number;
  readonly firstStep: number;
  readonly steps: readonly JournalStep[];
  readonly spans: readonly RunSpan[];
  readonly ms: number | null;
  readonly marks: RunMarks;
  readonly spent: RunSpent | null;
  readonly runSpend: RunSpendFacts;
  readonly egressEnforcement: EgressEnforcement | null;
  readonly activity: AgentActivity | null;
  readonly background: readonly BackgroundTask[];
  /** What each checkout changed since the run began, as the runner diffed it when the attempt handed over. */
  readonly workingCopyDiff: readonly CheckoutDiff[] | null;
}

type TrailCallEnding = 'completed' | 'failed' | 'unfinished' | 'refused';

export interface TrailOutput {
  readonly head: string;
  readonly omittedLines: number;
  readonly tail: string;
  readonly failureLines: readonly string[];
}

export interface TrailCall {
  readonly step: number;
  readonly journalStep: number;
  readonly subagentId: string | null;
  readonly server: string | null;
  readonly tool: string;
  readonly kind: string | null;
  readonly title: string;
  readonly paths: readonly string[];
  readonly input: string | null;
  readonly inputCut: boolean;
  readonly output: TrailOutput | null;
  readonly ending: TrailCallEnding;
  readonly startedAt: Date;
}

export interface TrailSpend {
  readonly at: Date;
  readonly session: string;
  readonly subagentId: string | null;
  readonly cost: SpentCost | null;
}

export interface TrailSetupStep {
  readonly name: string;
  readonly ms: number;
}

export interface TrailTiming {
  readonly startedAt: Date;
  readonly readyAt: Date | null;
  readonly agentEndedAt: Date | null;
  readonly setupSteps: readonly TrailSetupStep[];
}

interface RunTrail {
  readonly runId: string;
  readonly attempt: number;
  readonly steps: number;
  readonly calls: readonly TrailCall[];
  readonly spending: readonly TrailSpend[];
  readonly timing: TrailTiming | null;
}

export type RunTrailRead =
  | { readonly kind: 'read'; readonly trail: RunTrail }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unbuilt'; readonly error: unknown };

export interface RecordedAttempt {
  readonly runId: string;
  readonly attempt: number;
  readonly recordedAt: Date;
}

export interface RecordedAttemptsPage {
  readonly attempts: readonly RecordedAttempt[];
  readonly next: string | null;
}

export interface RunChanges {
  readonly runId: string;
  readonly checkouts: readonly string[];
  readonly paths: readonly string[];
}

export interface RunStepCounts {
  readonly stepCount: number;
  readonly messageCount: number;
}

export interface JournalledRun extends RunStepCounts {
  readonly runId: string;
  readonly createdAt: Date;
}

export interface FileChange {
  readonly path: string;
  readonly before: string;
  readonly after: string;
  readonly omitted: boolean;
}

export interface ChangeHunk {
  readonly id: string;
  readonly path: string;
  readonly index: number;
  readonly header: string;
  readonly lines: readonly string[];
}
