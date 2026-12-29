import { OwnWorkJudged } from '@replays/domain/events/own-work-judged.event';
import { OwnWorkRechecked } from '@replays/domain/events/own-work-rechecked.event';
import { changeResultOf } from '@replays/domain/services/entry-result';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import {
  EntryJudging,
  type Unjudged,
} from '@replays/domain/value-objects/entry-judging.vo';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { OWN_WORK_ATTEMPT } from '@replays/domain/value-objects/judging-attempt';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { EntryOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { RunJudging } from '@replays/domain/value-objects/run-judging';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface State {
  readonly replayId: ReplayId;
  readonly workspaceId: WorkspaceId;
  readonly original: RunId;
  readonly taskId: TaskId;
  // The change people accepted in the end, which the work is judged against; null when there is none to compare with.
  readonly reference: AcceptedReference | null;
  // What the station's check said of the work, as last read; null on a judgment asked before it was read.
  readonly checks: ChangeChecks | null;
  readonly judging: EntryJudging;
  readonly requestedAt: Date;
  readonly version: number;
}

// A judged first run as a calibration reads it: scored on what its station's check and the judge said of it.
export type ScoredRun = Pick<
  EntryOutcome,
  | 'position'
  | 'original'
  | 'taskId'
  | 'hasEnded'
  | 'concluded'
  | 'succeeded'
  | 'reasons'
>;

/**
 * The judge's verdict, for one calibration, on the work a first run people sent back submitted: its diff, pull request
 * and note as they received them. A replay starts from the run's base and cannot meet a conflict the base made later,
 * and repeats an omission only by chance, so whether the judge fails what was sent back is read on the work itself
 * (R11-P3-18).
 */
export class OwnWorkJudgment extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  // A work with no accepted change to compare with, or whose accepted change is its own, cannot be judged.
  static requested(input: {
    replayId: ReplayId;
    workspaceId: WorkspaceId;
    original: RunId;
    taskId: TaskId;
    reference: AcceptedReference | null;
    checks: ChangeChecks | null;
    at: Date;
  }): OwnWorkJudgment {
    const reference =
      input.reference && !input.reference.run.equals(input.original)
        ? input.reference
        : null;
    const judgment = new OwnWorkJudgment({
      replayId: input.replayId,
      workspaceId: input.workspaceId,
      original: input.original,
      taskId: input.taskId,
      reference,
      checks: input.checks,
      judging: reference
        ? EntryJudging.requested()
        : EntryJudging.failed('no-reference'),
      requestedAt: input.at,
      version: 0,
    });

    if (!reference) {
      judgment.settledEvent();
    }

    return judgment;
  }

  static rehydrate(state: State): OwnWorkJudgment {
    if (state.version < 0) {
      throw new InconsistentStateError(
        'own work judgment',
        'has a negative version',
      );
    }
    if (state.reference === null && state.judging.pending) {
      throw new InconsistentStateError(
        'own work judgment',
        'waits on a judging with nothing to compare the work with',
      );
    }

    return new OwnWorkJudgment(state);
  }

  get replayId(): ReplayId {
    return this.state.replayId;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get original(): RunId {
    return this.state.original;
  }

  get taskId(): TaskId {
    return this.state.taskId;
  }

  get reference(): AcceptedReference | null {
    return this.state.reference;
  }

  get checks(): ChangeChecks | null {
    return this.state.checks;
  }

  get judging(): EntryJudging {
    return this.state.judging;
  }

  get requestedAt(): Date {
    return this.state.requestedAt;
  }

  get version(): number {
    return this.state.version;
  }

  get isPending(): boolean {
    return this.state.judging.pending;
  }

  get awaitedJudging(): RunJudging | null {
    return this.isPending
      ? { runId: this.state.original, judging: OWN_WORK_ATTEMPT }
      : null;
  }

  get verdict(): JudgeVerdict | null {
    return this.state.judging.verdict;
  }

  // The checks read again as the verdict comes back, so a check that was still running when the judge was asked counts once it ended.
  judged(verdict: JudgeVerdict, checks?: ChangeChecks): OwnWorkJudgment {
    return this.settled(EntryJudging.judged(verdict), checks);
  }

  failed(why: Unjudged, checks?: ChangeChecks): OwnWorkJudgment {
    return this.settled(EntryJudging.failed(why), checks);
  }

  /**
   * The station's check on the work, read again because it moved on: a check that ends after the verdict came back still
   * scores the work, and the calibration reads it again.
   */
  rechecked(checks: ChangeChecks): OwnWorkJudgment {
    const latest = this.latestChecks(checks);

    if (this.isDeleted || latest === this.state.checks) {
      return this;
    }

    const next = new OwnWorkJudgment({ ...this.state, checks: latest });

    next.inheritEvents(this);
    if (!next.isPending) {
      next.record(
        new OwnWorkRechecked(this.state.replayId, this.state.workspaceId),
      );
    }

    return next;
  }

  // A later calibration asked the judge about the same work: this one's judging will not come back.
  superseded(): OwnWorkJudgment {
    return this.failed('interrupted');
  }

  /**
   * How a calibration reads it, at a position of its own, by the rule that scores a replay: the judge's verdict on the
   * note and diff, unless the station's check failed the work, which fails it, or never ran on it (as when its change
   * stack was not generated), which leaves a pass unscored (R11-P3-50). A check that has not ended scores nothing yet, as
   * for a replay; a judgment asked before checks were read is scored on its verdict alone.
   */
  scoredAt(position: number): ScoredRun {
    const result = changeResultOf(
      { checks: false },
      {
        checks: this.state.checks ?? ChangeChecks.of([]),
        measures: null,
        judging: this.state.judging,
      },
    );

    return {
      position,
      original: this.state.original,
      taskId: this.state.taskId,
      hasEnded: true,
      concluded: result.concluded,
      succeeded: result.succeeded,
      reasons: result.reasons,
    };
  }

  delete(): OwnWorkJudgment {
    return new OwnWorkJudgment(this.state, true);
  }

  // A read that finds the check not ended does not undo one that found it ended: the reads may land out of order.
  private latestChecks(read: ChangeChecks | undefined): ChangeChecks | null {
    const known = this.state.checks;

    if (!read || (known && known.equals(read))) {
      return known;
    }

    return read.pending && known && !known.pending ? known : read;
  }

  private settled(
    judging: EntryJudging,
    checks?: ChangeChecks,
  ): OwnWorkJudgment {
    if (!this.isPending) {
      return this;
    }

    const next = new OwnWorkJudgment({
      ...this.state,
      judging,
      checks: this.latestChecks(checks),
    });

    next.inheritEvents(this);
    next.settledEvent();

    return next;
  }

  private settledEvent(): void {
    this.record(new OwnWorkJudged(this.state.replayId, this.state.workspaceId));
  }
}

// Whether the judge still owes a verdict on work a calibration asked about.
export const owesOwnWork = (judgments: readonly OwnWorkJudgment[]): boolean =>
  judgments.some((each) => each.isPending);

// The first runs people sent back, among those a calibration replays, whose work it has not asked the judge about yet, each with its task.
export const ownWorkToAsk = (
  originals: readonly RunId[],
  entries: readonly Pick<EntryOutcome, 'original' | 'taskId'>[],
  sentBack: ReadonlySet<string>,
  asked: readonly OwnWorkJudgment[],
): readonly { readonly original: RunId; readonly taskId: TaskId }[] =>
  originals.flatMap((original) => {
    const entry = entries.find((each) => each.original.equals(original));

    return entry &&
      sentBack.has(original.value) &&
      !asked.some((each) => each.original.equals(original))
      ? [{ original, taskId: entry.taskId }]
      : [];
  });

// The judged work of first runs a calibration read, each at a position after the entries of its replays, and the verdict at each: what a judge proposal marks again.
// A work is read once, on its newest verdict: the readings a calibration pools may each have asked about the same work, which is one run people sent back, not one per reading.
export const ownWorkReadOf = (
  judgments: readonly OwnWorkJudgment[],
  after: readonly Pick<EntryOutcome, 'position'>[],
): {
  readonly runs: readonly ScoredRun[];
  readonly verdictAt: (position: number) => JudgeVerdict | null;
} => {
  const from = Math.max(-1, ...after.map((each) => each.position)) + 1;
  const newest = new Map<string, OwnWorkJudgment>();

  for (const each of judgments) {
    const known = newest.get(each.original.value);

    if (
      each.verdict !== null &&
      (!known || known.requestedAt.getTime() < each.requestedAt.getTime())
    ) {
      newest.set(each.original.value, each);
    }
  }

  const judged = [...newest.values()].sort(
    (one, other) =>
      one.requestedAt.getTime() - other.requestedAt.getTime() ||
      one.original.value.localeCompare(other.original.value),
  );
  const verdicts = new Map(
    judged.map((each, at) => [from + at, each.verdict] as const),
  );

  return {
    runs: judged.map((each, at) => each.scoredAt(from + at)),
    verdictAt: (position) => verdicts.get(position) ?? null,
  };
};
