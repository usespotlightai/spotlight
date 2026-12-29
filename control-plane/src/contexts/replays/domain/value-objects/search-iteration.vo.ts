import {
  SEARCH_ITERATION_LIFECYCLE,
  type SearchIterationState,
} from '@replays/domain/lifecycles/search-iteration.lifecycle';
import type { ReplayCharge } from '@replays/domain/services/replay-charge';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { FailureCause } from '@replays/domain/value-objects/failure-cause.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import type { ReflectionResult } from '@replays/domain/value-objects/reflection-result';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayEndState } from '@replays/domain/value-objects/replay-state';
import type { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import { startOf } from '@shared-kernel/domain/cut';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const SEARCH_ITERATION_KINDS = [
  'propose',
  'reflect',
  'request',
] as const;

export type SearchIterationKind = (typeof SEARCH_ITERATION_KINDS)[number];

export const ATTEMPTS_PER_PROPOSAL = 3;

// It may quote the file.
const MAX_REASON = 1_000;

interface Looked {
  readonly incumbent: CandidateId;
  readonly reflectedOn: readonly ReflectedTask[];
  readonly causes: readonly FailureCause[];
}

interface Proposing {
  readonly proposals: readonly SearchProposal[];
  readonly attempts: number;
  // Why the station's file took none of the last change that Spotlight refused for it, or null if it refused none for that.
  readonly unwritable: string | null;
}

export type SearchIterationWork = StateOf<
  SearchIterationKind,
  {
    propose: Proposing & { readonly runId: RunId };
    request: Proposing;
    reflect: {
      readonly runId: RunId;
      readonly looked: Looked | null;
      readonly result: ReflectionResult | null;
    };
  }
>;

export type AgentIterationKind = Exclude<SearchIterationKind, 'request'>;

interface IterationState {
  readonly number: number;
  readonly state: SearchIterationState;
  readonly work: SearchIterationWork;
  readonly agentSpent: ModelSpent | null;
}

const cannot = (what: string): InconsistentStateError =>
  new InconsistentStateError('search iteration', `cannot ${what}`);

export class SearchIteration {
  private constructor(private readonly state: IterationState) {}

  static wanted(
    number: number,
    runId: RunId,
    kind: AgentIterationKind,
  ): SearchIteration {
    return new SearchIteration({
      number,
      state: 'wanted',
      work:
        kind === 'reflect'
          ? { kind, runId, looked: null, result: null }
          : { kind, runId, proposals: [], attempts: 0, unwritable: null },
      agentSpent: null,
    });
  }

  static requested(number: number): SearchIteration {
    return new SearchIteration({
      number,
      state: 'wanted',
      work: { kind: 'request', proposals: [], attempts: 0, unwritable: null },
      agentSpent: null,
    });
  }

  static rehydrate(state: IterationState): SearchIteration {
    if (!Number.isInteger(state.number) || state.number < 1) {
      throw new InconsistentStateError(
        'search iteration',
        `is numbered ${state.number}, not from 1 up`,
      );
    }

    return new SearchIteration(state);
  }

  get number(): number {
    return this.state.number;
  }

  get work(): SearchIterationWork {
    return this.state.work;
  }

  get runId(): RunId | null {
    const { work } = this.state;

    return work.kind === 'request' ? null : work.runId;
  }

  get kind(): SearchIterationKind {
    return this.state.work.kind;
  }

  get reflects(): boolean {
    return this.state.work.kind === 'reflect';
  }

  get incumbent(): CandidateId | null {
    return this.looked?.incumbent ?? null;
  }

  get result(): ReflectionResult | null {
    const { work } = this.state;

    return work.kind === 'reflect' ? work.result : null;
  }

  get endedSearch(): boolean {
    const { result } = this;

    return result !== null && result !== 'continued';
  }

  get reflectedOn(): readonly ReflectedTask[] {
    return this.looked?.reflectedOn ?? [];
  }

  get causes(): readonly FailureCause[] {
    return this.looked?.causes ?? [];
  }

  get foundConfigCause(): boolean {
    return this.causes.some((each) => each.configCanFix);
  }

  get current(): SearchIterationState {
    return this.state.state;
  }

  get proposals(): readonly SearchProposal[] {
    const { work } = this.state;

    return work.kind === 'reflect' ? [] : work.proposals;
  }

  get attempts(): number {
    const { work } = this.state;

    return work.kind === 'reflect' ? 0 : work.attempts;
  }

  get unwritable(): string | null {
    const { work } = this.state;

    return work.kind === 'reflect' ? null : work.unwritable;
  }

  get agentSpent(): ModelSpent | null {
    return this.state.agentSpent;
  }

  get ownsActiveRun(): boolean {
    return (
      this.runId !== null &&
      !SEARCH_ITERATION_LIFECYCLE.isTerminal(this.state.state)
    );
  }

  get awaitsRequests(): boolean {
    return this.state.work.kind === 'request' && this.state.state === 'wanted';
  }

  get isClosed(): boolean {
    return (
      !this.ownsActiveRun &&
      this.state.agentSpent !== null &&
      this.proposals.every((each) => each.replay.hasEnded)
    );
  }

  get awaitsAgentSpend(): boolean {
    return (
      this.runId !== null &&
      !this.ownsActiveRun &&
      this.state.agentSpent === null
    );
  }

  agentUnpriced(ceiling: Money): boolean {
    const spent = this.state.agentSpent;

    return (
      spent !== null &&
      (spent.unpriced > 0 ||
        spent.spends.some((each) => !each.sameCurrencyAs(ceiling)))
    );
  }

  get cameToNothing(): boolean {
    return (
      !this.reflects && !this.proposals.some((each) => each.improved === true)
    );
  }

  ran(run: RunId): boolean {
    return this.runId?.equals(run) ?? false;
  }

  mayPropose(max: number): boolean {
    return (
      !this.reflects &&
      this.ownsActiveRun &&
      this.proposals.length < max &&
      this.attempts < max * ATTEMPTS_PER_PROPOSAL
    );
  }

  queued(): SearchIteration {
    return SEARCH_ITERATION_LIFECYCLE.can('queue', this.state.state)
      ? this.with({
          state: SEARCH_ITERATION_LIFECYCLE.next('queue', this.state.state),
        })
      : this;
  }

  ended(failed: boolean, started: boolean): SearchIteration {
    if (!this.ownsActiveRun) {
      return this;
    }

    return this.with({
      state: SEARCH_ITERATION_LIFECYCLE.next(
        failed ? 'fail' : 'end',
        this.state.state,
      ),
      agentSpent: this.state.agentSpent ?? (started ? null : ModelSpent.none()),
    });
  }

  acceptProposal(proposal: SearchProposal): SearchIteration {
    const { work } = this.state;

    if (work.kind === 'reflect') {
      throw cannot('accept a proposal while it looks into failing tasks');
    }

    return this.with({
      work: {
        ...work,
        proposals: [...work.proposals, proposal],
        attempts: work.attempts + 1,
      },
    });
  }

  taken(proposals: readonly SearchProposal[]): SearchIteration {
    const { work } = this.state;

    if (!this.awaitsRequests || work.kind !== 'request') {
      return this;
    }

    return this.with({
      state: SEARCH_ITERATION_LIFECYCLE.next('take', this.state.state),
      work: { ...work, proposals: [...proposals], attempts: proposals.length },
      agentSpent: ModelSpent.none(),
    });
  }

  reflectingOn(
    incumbent: CandidateId,
    tasks: readonly ReflectedTask[],
  ): SearchIteration {
    const { work } = this.state;

    if (
      work.kind !== 'reflect' ||
      !SEARCH_ITERATION_LIFECYCLE.can('findNoFailures', this.state.state) ||
      work.looked !== null
    ) {
      return this;
    }

    return tasks.length > 0
      ? this.with({
          work: {
            ...work,
            looked: { incumbent, reflectedOn: [...tasks], causes: [] },
          },
        })
      : this.with({
          state: SEARCH_ITERATION_LIFECYCLE.next(
            'findNoFailures',
            this.state.state,
          ),
          work: {
            ...work,
            looked: { incumbent, reflectedOn: [], causes: [] },
            result: 'no-failures',
          },
          agentSpent: ModelSpent.none(),
        });
  }

  concluded(result: ReflectionResult): SearchIteration {
    const { work } = this.state;

    if (work.kind !== 'reflect') {
      throw cannot('conclude a reflection while it proposes candidates');
    }

    return work.result ? this : this.with({ work: { ...work, result } });
  }

  taskReflectedOn(taskId: TaskId): ReflectedTask | null {
    return this.reflectedOn.find((each) => each.isAbout(taskId)) ?? null;
  }

  causeRecorded(cause: FailureCause): SearchIteration {
    const { work } = this.state;

    if (work.kind !== 'reflect' || work.looked === null) {
      throw cannot('record a cause for a task it never looked into');
    }

    return this.with({
      work: {
        ...work,
        looked: {
          ...work.looked,
          causes: [
            ...work.looked.causes.filter((each) => !each.isAbout(cause.taskId)),
            cause,
          ],
        },
      },
    });
  }

  rejected(unwritable: string | null = null): SearchIteration {
    const { work } = this.state;

    if (work.kind === 'reflect') {
      throw cannot('reject a proposal while it looks into failing tasks');
    }

    return this.with({
      work: {
        ...work,
        attempts: work.attempts + 1,
        unwritable:
          unwritable === null
            ? work.unwritable
            : startOf(unwritable, MAX_REASON),
      },
    });
  }

  spentByAgent(spent: ModelSpent): SearchIteration {
    return this.state.agentSpent ? this : this.with({ agentSpent: spent });
  }

  replayEnded(
    replayId: ReplayId,
    end: ReplayEndState,
    charge: ReplayCharge,
    improved: boolean,
  ): SearchIteration {
    return this.withProposals((each) =>
      each.replayEnded(replayId, end, charge, improved),
    );
  }

  replaySpent(replayId: ReplayId, charge: ReplayCharge): SearchIteration {
    return this.withProposals((each) => each.replaySpent(replayId, charge));
  }

  replayStarted(replayId: ReplayId): SearchIteration {
    return this.withProposals((each) => each.replayStarted(replayId));
  }

  private get looked(): Looked | null {
    const { work } = this.state;

    return work.kind === 'reflect' ? work.looked : null;
  }

  private withProposals(
    change: (proposal: SearchProposal) => SearchProposal,
  ): SearchIteration {
    const { work } = this.state;

    if (work.kind === 'reflect') {
      return this;
    }

    const proposals = work.proposals.map(change);

    return proposals.every((each, at) => each === work.proposals[at])
      ? this
      : this.with({ work: { ...work, proposals } });
  }

  private with(part: Partial<IterationState>): SearchIteration {
    return new SearchIteration({ ...this.state, ...part });
  }
}
