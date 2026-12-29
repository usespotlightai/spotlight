import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { InvalidHoldTransitionError } from '@work/domain/exceptions/invalid-hold-transition.error';
import {
  HOLD_LIFECYCLE,
  type HoldStatus,
} from '@work/domain/lifecycles/hold.lifecycle';
import { HoldRights, type HoldViewer } from '@work/domain/services/hold-rights';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import type { HoldEnd } from '@work/domain/value-objects/hold-end';
import type { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  type HoldVerdict,
  UNSAID_HOLD_VERDICT,
} from '@work/domain/value-objects/hold-verdict';
import type { TurnHeads } from '@work/domain/value-objects/turn-heads.vo';
import type { Voice } from '@work/domain/value-objects/voice.vo';

export type HoldStage = StateOf<
  HoldStatus,
  {
    // The line's move the hold keeps until the run resumes, with the summary and happening that made it.
    open: { readonly heldMove: DeferredMove | null };
    ended: {
      readonly at: Date;
      readonly end: HoldEnd;
      readonly verdict: HoldVerdict;
      readonly fromHeads: readonly CheckoutHead[];
      readonly toHeads: readonly CheckoutHead[];
    };
  }
>;

interface HoldState {
  readonly id: HoldId;
  readonly by: UserId;
  readonly chat: ChatId | null;
  readonly stationId: StationId;
  readonly from: RunId | null;
  readonly turns: readonly RunId[];
  readonly startedAt: Date;
  readonly stage: HoldStage;
}

const problemOf = (state: HoldState): string | null => {
  const { stage } = state;

  if (
    stage.kind === 'ended' &&
    stage.at.getTime() < state.startedAt.getTime()
  ) {
    return 'ended before it started';
  }

  if (stage.kind === 'open' && stage.heldMove?.to.equals(state.stationId)) {
    return 'holds a move to the station it is at';
  }

  if (state.chat && state.from) {
    return 'was put on hold for a chat but holds from a line run';
  }

  if (state.chat && stage.kind === 'ended' && stage.verdict !== 'exploring') {
    return 'was put on hold for a chat but counts against the line';
  }

  if (state.chat && state.turns.length > 0) {
    return 'was put on hold for a chat but counts turns of the task';
  }

  const from = state.from;

  if (from && state.turns.some((each) => each.equals(from))) {
    return 'counts the line run it held from as one of its turns';
  }

  return null;
};

const lastPerCheckout = (
  heads: readonly CheckoutHead[],
): readonly CheckoutHead[] => [
  ...new Map(heads.map((each) => [each.path, each])).values(),
];

const firstPerCheckout = (
  heads: readonly CheckoutHead[],
): readonly CheckoutHead[] =>
  heads.filter(
    (each, index) =>
      heads.findIndex((other) => other.path === each.path) === index,
  );

export class Hold {
  private constructor(private readonly state: HoldState) {}

  static start(input: {
    id: HoldId;
    by: UserId;
    stationId: StationId;
    from: RunId | null;
    at: Date;
  }): Hold {
    return Hold.started({ ...input, chat: null });
  }

  static forChat(input: {
    id: HoldId;
    by: UserId;
    chat: ChatId;
    stationId: StationId;
    at: Date;
  }): Hold {
    return Hold.started({ ...input, from: null });
  }

  private static started(input: {
    id: HoldId;
    by: UserId;
    chat: ChatId | null;
    stationId: StationId;
    from: RunId | null;
    at: Date;
  }): Hold {
    return new Hold({
      id: input.id,
      by: input.by,
      chat: input.chat,
      stationId: input.stationId,
      from: input.from,
      turns: [],
      startedAt: input.at,
      stage: { kind: 'open', heldMove: null },
    });
  }

  static rehydrate(state: HoldState): Hold {
    const problem = problemOf(state);

    if (nonEmpty(problem)) {
      throw new InconsistentStateError('hold', problem);
    }

    return new Hold(state);
  }

  get id(): HoldId {
    return this.state.id;
  }

  get by(): UserId {
    return this.state.by;
  }

  get chat(): ChatId | null {
    return this.state.chat;
  }

  get stationId(): StationId {
    return this.state.stationId;
  }

  get from(): RunId | null {
    return this.state.from;
  }

  get stage(): HoldStage {
    return this.state.stage;
  }

  get verdict(): HoldVerdict {
    return this.endedStage?.verdict ?? UNSAID_HOLD_VERDICT;
  }

  get turns(): readonly RunId[] {
    return this.state.turns;
  }

  get heldMove(): DeferredMove | null {
    const { stage } = this.state;

    return stage.kind === 'open' ? stage.heldMove : null;
  }

  get startedAt(): Date {
    return this.state.startedAt;
  }

  get endedAt(): Date | null {
    return this.endedStage?.at ?? null;
  }

  get end(): HoldEnd | null {
    return this.endedStage?.end ?? null;
  }

  get fromHeads(): readonly CheckoutHead[] {
    return this.endedStage?.fromHeads ?? [];
  }

  get toHeads(): readonly CheckoutHead[] {
    return this.endedStage?.toHeads ?? [];
  }

  get open(): boolean {
    return this.state.stage.kind === 'open';
  }

  countsTurn(runId: RunId): boolean {
    return this.state.turns.some((each) => each.equals(runId));
  }

  get takesTurns(): boolean {
    return HoldRights.takesTurns(this.state);
  }

  takesTurnsFrom(voice: Voice): boolean {
    return this.takesTurns && voice.isPerson && voice.author !== null;
  }

  endableBy(person: UserId): boolean {
    return HoldRights.endableBy(this.state, person);
  }

  endsWithAccessOf(person: UserId): boolean {
    return HoldRights.endsWithAccessOf(this.state, person);
  }

  drivenBy(viewer: HoldViewer): boolean {
    return HoldRights.drives(this.state, viewer);
  }

  withTurn(runId: RunId): Hold {
    this.openStage('take a turn');

    if (this.state.chat) {
      throw new InvalidHoldTransitionError(
        'for a chat cannot take a turn, because the chat does the work',
      );
    }

    if (this.state.from?.equals(runId)) {
      throw new InvalidHoldTransitionError(
        'cannot count the line run it held from as one of its turns',
      );
    }

    return this.countsTurn(runId)
      ? this
      : this.with({ turns: [...this.state.turns, runId] });
  }

  holdingMove(move: DeferredMove): Hold {
    const open = this.openStage('hold a move');

    if (move.to.equals(this.state.stationId)) {
      throw new InvalidHoldTransitionError(
        'cannot hold a move to the station it is at',
      );
    }

    return this.with({ stage: { ...open, heldMove: move } });
  }

  ended(input: {
    end: HoldEnd;
    verdict: HoldVerdict | null;
    turnHeads: readonly TurnHeads[];
    at: Date;
  }): Hold {
    const kind = HOLD_LIFECYCLE.next('end', this.state.stage.kind);

    if (input.at.getTime() < this.state.startedAt.getTime()) {
      throw new InvalidHoldTransitionError('cannot end before it started');
    }

    const verdict =
      input.verdict ?? (this.state.chat ? 'exploring' : this.verdict);

    if (this.state.chat && verdict !== 'exploring') {
      throw new InvalidHoldTransitionError(
        'for a chat cannot count against the line, because the line did no work on it',
      );
    }

    const inOrder = this.state.turns.flatMap((run) =>
      input.turnHeads.filter((each) => each.runId.equals(run)),
    );

    return this.with({
      stage: {
        kind,
        at: input.at,
        end: input.end,
        verdict,
        fromHeads: firstPerCheckout(inOrder.flatMap((each) => each.started)),
        toHeads: lastPerCheckout(inOrder.flatMap((each) => each.ended)),
      },
    });
  }

  equals(other: Hold): boolean {
    return this.state.id.equals(other.state.id);
  }

  private get endedStage(): Extract<HoldStage, { kind: 'ended' }> | null {
    const { stage } = this.state;

    return stage.kind === 'ended' ? stage : null;
  }

  private openStage(doing: string): Extract<HoldStage, { kind: 'open' }> {
    const { stage } = this.state;

    if (stage.kind !== 'open') {
      throw new InvalidHoldTransitionError(`that has ended cannot ${doing}`);
    }

    return stage;
  }

  private with(part: Partial<HoldState>): Hold {
    return Hold.rehydrate({ ...this.state, ...part });
  }
}
