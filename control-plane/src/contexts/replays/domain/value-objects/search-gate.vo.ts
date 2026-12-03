import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const DEFAULT_GATE_TASKS = 6;

export const DEFAULT_GATE_WAIT_DAYS = 21;

// The seed and each gated candidate replay every gate-(a) task this many times.
export const GATE_REPEATS = 2;

const DAY_MS = 24 * 60 * 60 * 1000;

// A live task the pattern showed on after the evidence pack was frozen, which no proposer saw.
export interface GateTask {
  readonly taskId: TaskId;
  readonly runId: RunId;
  readonly at: Date;
}

export interface GateReplay {
  readonly candidateId: CandidateId;
  readonly replay: SearchReplay;
}

interface GateState {
  readonly needed: number;
  readonly waitDays: number;
  readonly from: Date | null;
  readonly tasks: readonly GateTask[];
  readonly seed: SearchReplay | null;
  readonly replays: readonly GateReplay[];
  // Ended short of tasks when its wait ran out.
  readonly closed?: boolean;
  // Opened after the search finished, for these candidates, since its own tasks could not decide gate (a).
  readonly keep?: readonly CandidateId[];
  // The gate it replaced when it reopened, whose replays and tasks stay spent.
  readonly earlier?: SearchGate | null;
}

const counted = (value: number, least: number): boolean =>
  Number.isInteger(value) && value >= least;

/**
 * Gate (a) of a pattern search on prospective tasks: once a candidate passed
 * the screen, the evidence pack is frozen and the search waits for `needed`
 * new live tasks the pattern shows on, at most `waitDays`, then replays the
 * seed and the candidates on them.
 */
export class SearchGate {
  private constructor(private readonly state: GateState) {}

  static of(input: { needed: number; waitDays: number }): SearchGate {
    if (!counted(input.needed, 1) || !counted(input.waitDays, 1)) {
      throw new InvalidSearchError(
        'waits for at least one gate task, at least one day',
      );
    }

    return new SearchGate({
      needed: input.needed,
      waitDays: input.waitDays,
      from: null,
      tasks: [],
      seed: null,
      replays: [],
    });
  }

  // For a search that finished with candidates its held-out tasks could not decide: it waits for new tasks to gate them on.
  static reopened(input: {
    needed: number;
    waitDays: number;
    keep: readonly CandidateId[];
    at: Date;
    earlier?: SearchGate | null;
  }): SearchGate {
    if (input.keep.length === 0) {
      throw new InvalidSearchError('reopens its gate for some candidate');
    }

    return new SearchGate({
      ...SearchGate.of(input).state,
      from: input.at,
      keep: [...input.keep],
      earlier: input.earlier ?? null,
    });
  }

  get earlier(): SearchGate | null {
    return this.state.earlier ?? null;
  }

  // The tasks it and the gate it replaced replayed on.
  get spentTasks(): readonly GateTask[] {
    return [
      ...(this.earlier?.spentTasks ?? []),
      ...(this.hasReplayed ? this.state.tasks : []),
    ];
  }

  static rehydrate(state: GateState): SearchGate {
    const tasks = new Set(state.tasks.map((each) => each.taskId.value));

    if (
      !counted(state.needed, 1) ||
      !counted(state.waitDays, 1) ||
      tasks.size !== state.tasks.length ||
      (state.from === null && state.tasks.length > 0) ||
      (state.seed === null) !== (state.replays.length === 0)
    ) {
      throw new InconsistentStateError(
        'search gate',
        'records distinct tasks only once frozen, and replays its candidates with its seed',
      );
    }

    return new SearchGate({
      ...state,
      tasks: [...state.tasks],
      replays: [...state.replays],
    });
  }

  get needed(): number {
    return this.state.needed;
  }

  get waitDays(): number {
    return this.state.waitDays;
  }

  get from(): Date | null {
    return this.state.from;
  }

  get until(): Date | null {
    const { from } = this.state;

    return from && new Date(from.getTime() + this.state.waitDays * DAY_MS);
  }

  get tasks(): readonly GateTask[] {
    return this.state.tasks;
  }

  get seed(): SearchReplay | null {
    return this.state.seed;
  }

  get replays(): readonly GateReplay[] {
    return this.state.replays;
  }

  get allReplays(): readonly SearchReplay[] {
    const { seed } = this.state;

    return [
      ...(this.earlier?.allReplays ?? []),
      ...(seed ? [seed, ...this.state.replays.map((each) => each.replay)] : []),
    ];
  }

  get isReopened(): boolean {
    return (this.state.keep?.length ?? 0) > 0;
  }

  get keep(): readonly CandidateId[] {
    return this.state.keep ?? [];
  }

  get isClosed(): boolean {
    return this.state.closed === true;
  }

  // It still waits for tasks, or replays them.
  get isPending(): boolean {
    return this.collects || (this.hasReplayed && !this.replaysEnded);
  }

  close(): SearchGate {
    return this.with({ closed: true });
  }

  get isFrozen(): boolean {
    return this.state.from !== null;
  }

  // Frozen and not yet replaying: it collects tasks.
  get collects(): boolean {
    return (
      this.state.from !== null &&
      this.state.seed === null &&
      this.state.closed !== true
    );
  }

  get hasReplayed(): boolean {
    return this.state.seed !== null;
  }

  get missing(): number {
    return Math.max(0, this.state.needed - this.state.tasks.length);
  }

  get hasEnough(): boolean {
    return this.missing === 0;
  }

  get replaysEnded(): boolean {
    return this.allReplays.every((each) => each.hasEnded);
  }

  // Its wait ran out before enough tasks came; one with enough waits on for its station.
  timedOut(at: Date): boolean {
    const { until } = this;

    return (
      this.collects &&
      !this.hasEnough &&
      until !== null &&
      at.getTime() >= until.getTime()
    );
  }

  isGateTask(taskId: TaskId): boolean {
    return this.state.tasks.some((each) => each.taskId.equals(taskId));
  }

  frozenAt(at: Date): SearchGate {
    return this.state.from ? this : this.with({ from: at });
  }

  // New tasks only: one it holds already keeps the run it was found on.
  found(tasks: readonly GateTask[]): SearchGate {
    if (!this.collects) {
      throw new InvalidSearchError(
        'records gate tasks only while it waits for them',
      );
    }

    const fresh = tasks.filter(
      (each, at) =>
        !this.isGateTask(each.taskId) &&
        tasks.findIndex((other) => other.taskId.equals(each.taskId)) === at,
    );

    return fresh.length === 0
      ? this
      : this.with({ tasks: [...this.state.tasks, ...fresh] });
  }

  // The tasks it replays on, with the run of each that the replay set holds; the others are dropped.
  replaying(
    tasks: readonly GateTask[],
    seed: SearchReplay,
    replays: readonly GateReplay[],
  ): SearchGate {
    if (!this.collects || replays.length === 0 || tasks.length === 0) {
      throw new InvalidSearchError(
        'replays its gate tasks once, with its seed and at least one candidate',
      );
    }

    return this.with({ tasks: [...tasks], seed, replays: [...replays] });
  }

  replayChanged(
    replayId: ReplayId,
    change: (replay: SearchReplay) => SearchReplay,
  ): SearchGate {
    const { seed } = this.state;
    const nextSeed = seed?.is(replayId) ? change(seed) : seed;
    const replays = this.state.replays.map((each) => {
      const replay = each.replay.is(replayId)
        ? change(each.replay)
        : each.replay;

      return replay === each.replay ? each : { ...each, replay };
    });

    const earlier = this.earlier?.replayChanged(replayId, change) ?? null;

    return nextSeed === seed &&
      earlier === this.earlier &&
      replays.every((each, at) => each === this.state.replays[at])
      ? this
      : this.with({ seed: nextSeed, replays, earlier });
  }

  holds(replayId: ReplayId): boolean {
    return this.allReplays.some((each) => each.is(replayId));
  }

  private with(part: Partial<GateState>): SearchGate {
    return new SearchGate({ ...this.state, ...part });
  }
}
