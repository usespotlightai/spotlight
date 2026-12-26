import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { GateBar } from '@replays/domain/value-objects/candidate-proof';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import type { SearchCutShort } from '@replays/domain/value-objects/search-stop-reason';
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

// The seed replayed on the first gate tasks while the rest come: when it shows the pattern on every repeat of them, gate (a) needs only these.
export interface GateProbe {
  readonly tasks: readonly GateTask[];
  readonly replay: SearchReplay;
  // Null until its runs are read.
  readonly everyRepeat: boolean | null;
}

export interface GateReplay {
  readonly candidateId: CandidateId;
  readonly replay: SearchReplay;
}

// What stops a finished search's gate before it could decide, as it would stop the search while it ran.
export type GateStop = Extract<
  SearchCutShort,
  'requested' | 'turned-off' | 'judge-changed' | 'station-gone'
>;

interface GateState {
  readonly needed: number;
  readonly waitDays: number;
  readonly from: Date | null;
  readonly tasks: readonly GateTask[];
  readonly seed: SearchReplay | null;
  readonly replays: readonly GateReplay[];
  // Ended before it could decide: short of tasks when its wait ran out, or stopped.
  readonly closed?: boolean;
  // Why it was stopped; none while it was not.
  readonly stoppedFor?: GateStop | null;
  // Opened after the search finished, for these candidates, since its own tasks could not decide gate (a).
  readonly keep?: readonly CandidateId[];
  // The gate it replaced when it reopened, whose replays and tasks stay spent.
  readonly earlier?: SearchGate | null;
  readonly probe?: GateProbe | null;
}

const counted = (value: number, least: number): boolean =>
  Number.isInteger(value) && value >= least;

// Fewer tasks than the sign test needs, read only once it ended, and the gate's seed only on the smaller bar.
const probeHolds = ({ probe, seed, needed }: GateState): boolean =>
  !probe ||
  (probe.tasks.length > 0 &&
    probe.tasks.length < needed &&
    (probe.everyRepeat === null || probe.replay.hasEnded) &&
    (!seed?.is(probe.replay.replayId) || probe.everyRepeat === true));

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
      (state.seed === null) !== (state.replays.length === 0) ||
      ((state.stoppedFor ?? null) !== null && state.closed !== true) ||
      !probeHolds(state)
    ) {
      throw new InconsistentStateError(
        'search gate',
        'records distinct tasks only once frozen, replays its candidates with its seed, and is closed once stopped',
      );
    }

    return new SearchGate({
      ...state,
      tasks: [...state.tasks],
      replays: [...state.replays],
    });
  }

  // The tasks gate (a) waits for: fewer once the probe showed the pattern on every repeat.
  get needed(): number {
    const { probe } = this.state;

    return probe?.everyRepeat ? probe.tasks.length : this.state.needed;
  }

  // The tasks the sign test needs, as the line set them.
  get signNeeded(): number {
    return this.state.needed;
  }

  // The bar gate (a) holds its candidates to, and why.
  get bar(): GateBar {
    const { probe } = this.state;

    return probe?.everyRepeat
      ? {
          kind: 'every-repeat',
          tasks: probe.tasks.length,
          instead: this.state.needed,
          repeats: GATE_REPEATS,
        }
      : {
          kind: 'sign',
          tasks: this.state.needed,
          probed: probe?.everyRepeat === false ? probe.tasks.length : null,
        };
  }

  get probe(): GateProbe | null {
    return this.state.probe ?? null;
  }

  get onEveryRepeat(): boolean {
    return this.state.probe?.everyRepeat === true;
  }

  // Its probe ended, and its runs are still to be read.
  get probeUnread(): boolean {
    const { probe } = this.state;

    return (
      probe !== null &&
      probe !== undefined &&
      probe.replay.hasEnded &&
      probe.everyRepeat === null
    );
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
    return [...(this.earlier?.allReplays ?? []), ...this.ownReplays];
  }

  // Its own replays, not those of the gate it replaced; a probe it gated on is its seed.
  get ownReplays(): readonly SearchReplay[] {
    const { seed, probe } = this.state;
    const probed =
      probe && !(seed?.is(probe.replay.replayId) ?? false)
        ? [probe.replay]
        : [];

    return [
      ...probed,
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

  get stoppedFor(): GateStop | null {
    return this.state.stoppedFor ?? null;
  }

  // It still waits for tasks, or replays them.
  get isPending(): boolean {
    return (
      this.collects ||
      (this.hasReplayed && !this.isClosed && !this.replaysEnded)
    );
  }

  // Closed short of the tasks it needs, with those it could replay; the others are dropped.
  closedWith(replayable: readonly GateTask[]): SearchGate {
    return this.with({ closed: true, tasks: [...replayable] });
  }

  // Closed while it waits for its tasks or replays them.
  stopped(why: GateStop): SearchGate {
    if (!this.isPending) {
      throw new InvalidSearchError(
        'stops its gate only while it waits for tasks or replays them',
      );
    }

    return this.with({ closed: true, stoppedFor: why });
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
    return Math.max(0, this.needed - this.state.tasks.length);
  }

  get hasEnough(): boolean {
    return this.isEnough(this.state.tasks);
  }

  // Whether it can decide on these tasks.
  isEnough(tasks: readonly GateTask[]): boolean {
    return tasks.length >= this.needed;
  }

  get replaysEnded(): boolean {
    return this.allReplays.every((each) => each.hasEnded);
  }

  // Its wait ran out before enough tasks came that can be replayed; one with enough waits on for its station, and one whose probe is still to be read, for how many it needs.
  timedOut(
    at: Date,
    replayable: readonly GateTask[] = this.state.tasks,
  ): boolean {
    const { until } = this;

    return (
      this.collects &&
      !this.isEnough(replayable) &&
      !this.probing &&
      !this.probeUnread &&
      until !== null &&
      at.getTime() >= until.getTime()
    );
  }

  // Its probe still runs: the wait ends only once it is known how many tasks it needs.
  get probing(): boolean {
    return this.state.probe?.replay.hasEnded === false;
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

  // Replays the seed on its first tasks, with the run of each that the replay set holds, before the rest come.
  probed(tasks: readonly GateTask[], replay: SearchReplay): SearchGate {
    if (
      !this.collects ||
      this.state.probe ||
      tasks.length === 0 ||
      tasks.length >= this.state.needed ||
      !tasks.every((each) => this.isGateTask(each.taskId))
    ) {
      throw new InvalidSearchError(
        'probes fewer of its gate tasks than the sign test needs, once',
      );
    }

    return this.with({
      probe: { tasks: [...tasks], replay, everyRepeat: null },
    });
  }

  probeRead(everyRepeat: boolean): SearchGate {
    const { probe } = this.state;

    if (!probe || !this.probeUnread) {
      throw new InvalidSearchError('reads its probe once, after it ended');
    }

    return this.with({ probe: { ...probe, everyRepeat } });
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
    const { seed, probe } = this.state;
    const nextSeed = seed?.is(replayId) ? change(seed) : seed;
    const nextProbe =
      probe && probe.replay.is(replayId)
        ? { ...probe, replay: change(probe.replay) }
        : probe;
    const replays = this.state.replays.map((each) => {
      const replay = each.replay.is(replayId)
        ? change(each.replay)
        : each.replay;

      return replay === each.replay ? each : { ...each, replay };
    });

    const earlier = this.earlier?.replayChanged(replayId, change) ?? null;

    return nextSeed === seed &&
      nextProbe === probe &&
      earlier === this.earlier &&
      replays.every((each, at) => each === this.state.replays[at])
      ? this
      : this.with({ seed: nextSeed, probe: nextProbe, replays, earlier });
  }

  holds(replayId: ReplayId): boolean {
    return this.allReplays.some((each) => each.is(replayId));
  }

  private with(part: Partial<GateState>): SearchGate {
    return new SearchGate({ ...this.state, ...part });
  }
}
