import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import {
  type ClaimEffect,
  type ClaimRef,
  movesTowardLiveWith,
  sameRef,
} from '@replays/domain/services/claim-change-selection';
import type {
  AddedMarks,
  ClaimSetChange,
} from '@replays/domain/services/rejudged-calibration';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const JUDGE_PROPOSAL_STAGES = [
  'proving',
  'proposed',
  'declined',
] as const;

export type JudgeProposalStage = (typeof JUDGE_PROPOSAL_STAGES)[number];

// kept: the team enforces every claim the judge is stricter on.
export const JUDGE_PROPOSAL_DECLINES = [
  'no-better',
  'unjudged',
  'kept',
] as const;

export type JudgeProposalDecline = (typeof JUDGE_PROPOSAL_DECLINES)[number];

export interface ThemeRef {
  readonly key: string;
  readonly summary: string;
  readonly corrections: number;
  readonly tasks: number;
}

// A claim for what people send work back for; such a claim is a deal-breaker, so it must hold.
export interface AddedClaim {
  readonly claim: string;
  readonly themes: readonly ThemeRef[];
  readonly mustHold: boolean;
}

// A claim of the judge that checks what people send work back for, proposed to hold whatever the threshold.
export interface HardenedClaim {
  readonly claim: string;
  readonly themes: readonly ThemeRef[];
}

// A claim replays of accepted work failed on, that no recurring correction asks for.
export interface RemovedClaim {
  readonly claim: string;
  readonly failed: number;
}

// A claim replays of accepted work failed on, that people now correct work for.
export interface KeptClaim {
  readonly claim: string;
  readonly failed: number;
  readonly theme: ThemeRef;
  readonly since: Date;
  readonly olderRuns: number;
  readonly runs: number;
}

export type ProposalMark =
  | {
      readonly run: string;
      readonly position: number;
      readonly state: 'pending';
    }
  | {
      readonly run: string;
      readonly position: number;
      readonly state: 'failed';
    }
  | {
      readonly run: string;
      readonly position: number;
      readonly state: 'marked';
      readonly marks: AddedMarks;
    };

export interface Reading {
  readonly before: CalibrationFigures;
  readonly after: CalibrationFigures;
}

interface State {
  readonly id: JudgeProposalId;
  readonly station: ReplayedStation;
  readonly stationKey: string;
  readonly setId: ReplaySetId;
  readonly replayId: ReplayId;
  readonly seedCandidateId: CandidateId;
  readonly fingerprint: StationFingerprint;
  readonly rubricVersion: RubricVersion | null;
  // What the proposal was made from; the station gets one proposal for each.
  readonly evidence: string;
  readonly claims: readonly string[];
  readonly passThreshold: number;
  readonly mustHold: readonly string[];
  readonly added: readonly AddedClaim[];
  readonly removed: readonly RemovedClaim[];
  readonly kept: readonly KeptClaim[];
  readonly hardened: readonly HardenedClaim[];
  readonly marks: readonly ProposalMark[];
  // Each change read alone, once concluded; empty before, or on proposals made before changes were read one by one.
  readonly effects: readonly ClaimEffect[];
  readonly estimate: Money;
  readonly stage: JudgeProposalStage;
  readonly before: CalibrationFigures;
  readonly after: CalibrationFigures | null;
  readonly declined: JudgeProposalDecline | null;
  readonly pullRequestId: ConfigPullRequestId | null;
  readonly createdAt: Date;
  readonly concludedAt: Date | null;
  readonly version: number;
}

const HOLDER = 'judge proposal';

const changesOf = (
  state: Pick<State, 'added' | 'hardened' | 'removed'>,
): readonly ClaimRef[] => [
  ...state.added.map((each) => ({ claim: each.claim, change: 'add' as const })),
  ...state.hardened.map((each) => ({
    claim: each.claim,
    change: 'harden' as const,
  })),
  ...state.removed.map((each) => ({
    claim: each.claim,
    change: 'remove' as const,
  })),
];

// The marks of the chosen added claims, out of those of all of them.
const marksOfSome = (
  marks: AddedMarks | null | undefined,
  at: readonly number[],
): AddedMarks | null | undefined =>
  marks && {
    results: at.map((each) => itemAt(marks.results, each) === true),
    inapplicable: at.flatMap((each, to) =>
      marks.inapplicable.includes(each) ? [to] : [],
    ),
  };

// Read on, once at least this share of the runs asked to be marked came back.
const MARKED_ENOUGH = 0.5;

export class JudgeProposal {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {}

  static start(
    input: Omit<
      State,
      | 'marks'
      | 'effects'
      | 'stage'
      | 'after'
      | 'declined'
      | 'pullRequestId'
      | 'concludedAt'
      | 'version'
    > & {
      readonly toMark: readonly { run: RunId; position: number }[];
    },
  ): JudgeProposal {
    const { toMark, ...rest } = input;

    return JudgeProposal.rehydrate({
      ...rest,
      marks:
        input.added.length > 0
          ? toMark.map((each) => ({
              run: each.run.value,
              position: each.position,
              state: 'pending',
            }))
          : [],
      effects: [],
      stage: 'proving',
      after: null,
      declined: null,
      pullRequestId: null,
      concludedAt: null,
      version: 0,
    });
  }

  static rehydrate(state: State): JudgeProposal {
    if (
      state.added.length === 0 &&
      state.removed.length === 0 &&
      state.kept.length === 0 &&
      state.hardened.length === 0
    ) {
      throw new InconsistentStateError(HOLDER, 'changes or keeps a claim');
    }
    if (state.mustHold.some((each) => !state.claims.includes(each))) {
      throw new InconsistentStateError(
        HOLDER,
        'holds only claims of the station’s judge',
      );
    }
    // A claim accepted work fails on keeps its kind: removing or keeping it decides.
    if (
      state.hardened.some(
        (each) =>
          !state.claims.includes(each.claim) ||
          state.mustHold.includes(each.claim) ||
          [...state.removed, ...state.kept].some(
            (other) => other.claim === each.claim,
          ),
      )
    ) {
      throw new InconsistentStateError(
        HOLDER,
        'makes must-hold only a claim of the judge that need not hold yet, and that it neither removes nor keeps',
      );
    }
    const changes = changesOf(state);

    if (
      state.effects.length > 0 &&
      (state.effects.length !== changes.length ||
        changes.some(
          (each) => !state.effects.some((other) => sameRef(other, each)),
        ))
    ) {
      throw new InconsistentStateError(
        HOLDER,
        'reads each of its changes, and only those, on its own',
      );
    }
    if (
      state.stage === 'proposed' &&
      state.effects.length > 0 &&
      !state.effects.some((each) => each.taken)
    ) {
      throw new InconsistentStateError(
        HOLDER,
        'takes a change when it proposes one',
      );
    }
    if ((state.stage === 'proposed') !== (state.pullRequestId !== null)) {
      throw new InconsistentStateError(
        HOLDER,
        'names its pull request when, and only when, it proposed a change',
      );
    }
    if ((state.stage === 'declined') !== (state.declined !== null)) {
      throw new InconsistentStateError(
        HOLDER,
        'says why when, and only when, it was declined',
      );
    }

    return new JudgeProposal(state);
  }

  get id(): JudgeProposalId {
    return this.state.id;
  }

  get station(): ReplayedStation {
    return this.state.station;
  }

  get stationKey(): string {
    return this.state.stationKey;
  }

  get setId(): ReplaySetId {
    return this.state.setId;
  }

  get replayId(): ReplayId {
    return this.state.replayId;
  }

  get seedCandidateId(): CandidateId {
    return this.state.seedCandidateId;
  }

  get fingerprint(): StationFingerprint {
    return this.state.fingerprint;
  }

  get rubricVersion(): RubricVersion | null {
    return this.state.rubricVersion;
  }

  get evidence(): string {
    return this.state.evidence;
  }

  get claims(): readonly string[] {
    return this.state.claims;
  }

  get passThreshold(): number {
    return this.state.passThreshold;
  }

  get mustHold(): readonly string[] {
    return this.state.mustHold;
  }

  get hardened(): readonly HardenedClaim[] {
    return this.state.hardened;
  }

  get added(): readonly AddedClaim[] {
    return this.state.added;
  }

  get removed(): readonly RemovedClaim[] {
    return this.state.removed;
  }

  get kept(): readonly KeptClaim[] {
    return this.state.kept;
  }

  get marks(): readonly ProposalMark[] {
    return this.state.marks;
  }

  get effects(): readonly ClaimEffect[] {
    return this.state.effects;
  }

  get changes(): readonly ClaimRef[] {
    return changesOf(this.state);
  }

  // Every change until the proposal concluded on which it takes.
  takes(change: ClaimRef): boolean {
    const effect = this.state.effects.find((each) => sameRef(each, change));

    return effect?.taken ?? this.state.effects.length === 0;
  }

  get takenAdded(): readonly AddedClaim[] {
    return this.state.added.filter((each) =>
      this.takes({ claim: each.claim, change: 'add' }),
    );
  }

  get takenHardened(): readonly HardenedClaim[] {
    return this.state.hardened.filter((each) =>
      this.takes({ claim: each.claim, change: 'harden' }),
    );
  }

  get takenRemoved(): readonly RemovedClaim[] {
    return this.state.removed.filter((each) =>
      this.takes({ claim: each.claim, change: 'remove' }),
    );
  }

  get estimate(): Money {
    return this.state.estimate;
  }

  get stage(): JudgeProposalStage {
    return this.state.stage;
  }

  get before(): CalibrationFigures {
    return this.state.before;
  }

  get after(): CalibrationFigures | null {
    return this.state.after;
  }

  get declined(): JudgeProposalDecline | null {
    return this.state.declined;
  }

  get pullRequestId(): ConfigPullRequestId | null {
    return this.state.pullRequestId;
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  get concludedAt(): Date | null {
    return this.state.concludedAt;
  }

  get version(): number {
    return this.state.version;
  }

  get isProving(): boolean {
    return this.state.stage === 'proving';
  }

  // The claims the judge would check: the station's without the removed ones, then the added ones.
  get proposedClaims(): readonly string[] {
    const removed = new Set(this.takenRemoved.map((each) => each.claim));

    return [
      ...this.state.claims.filter((each) => !removed.has(each)),
      ...this.takenAdded.map((each) => each.claim),
    ];
  }

  // The claims that would hold whatever the threshold: the station's that stay, those made must-hold, and the added must-hold ones.
  get proposedMustHold(): readonly string[] {
    return this.changeWith(
      changesOf({
        added: this.takenAdded,
        hardened: this.takenHardened,
        removed: this.takenRemoved,
      }),
    ).mustHold;
  }

  // The claim set with only these changes, read on the runs marked on all the added claims.
  changeWith(changes: readonly ClaimRef[]): ClaimSetChange {
    const { removed, mustHold, hardened, added } = this.state;
    const has = (claim: string, change: ClaimRef['change']): boolean =>
      changes.some((each) => sameRef(each, { claim, change }));
    const gone = new Set(
      removed
        .filter((each) => has(each.claim, 'remove'))
        .map((each) => each.claim),
    );
    const adding = added.filter((each) => has(each.claim, 'add'));

    return {
      added: adding.map((each) => each.claim),
      removed: [...gone],
      mustHold: [
        ...new Set([
          ...mustHold.filter((each) => !gone.has(each)),
          ...hardened
            .filter((each) => has(each.claim, 'harden'))
            .map((each) => each.claim),
          ...adding.filter((each) => each.mustHold).map((each) => each.claim),
        ]),
      ],
      onMarkedRuns: added.length > 0,
    };
  }

  // The marks of the added claims among these changes.
  marksWith(
    changes: readonly ClaimRef[],
    position: number,
  ): AddedMarks | null | undefined {
    const at = this.state.added.flatMap((each, index) =>
      changes.some((one) => sameRef(one, { claim: each.claim, change: 'add' }))
        ? [index]
        : [],
    );

    return marksOfSome(this.marksAt(position), at);
  }

  get changesClaims(): boolean {
    return this.changes.length > 0;
  }

  get allMarked(): boolean {
    return this.state.marks.every((each) => each.state !== 'pending');
  }

  // Too few runs came back marked to read the added claims on.
  get markedTooFew(): boolean {
    const { marks, added } = this.state;

    return (
      added.length > 0 &&
      marks.filter((each) => each.state === 'marked').length <
        Math.max(1, marks.length * MARKED_ENOUGH)
    );
  }

  movesTowardLive(reading: Reading, standard: CalibrationStandard): boolean {
    return movesTowardLiveWith(
      this.state.effects.length > 0
        ? this.state.effects.filter((each) => each.taken)
        : this.changes,
      reading,
      standard,
    );
  }

  marksAt(position: number): AddedMarks | null | undefined {
    const mark = this.state.marks.find((each) => each.position === position);

    if (!mark) {
      return undefined;
    }

    return mark.state === 'marked' ? mark.marks : null;
  }

  holds(run: RunId): boolean {
    return this.state.marks.some((each) => each.run === run.value);
  }

  // Marks that do not answer each added claim count as failed.
  marked(run: RunId, answer: AddedMarks | null): JudgeProposal {
    const pending = (each: ProposalMark): boolean =>
      each.run === run.value && each.state === 'pending';
    const marks =
      answer?.results.length === this.state.added.length ? answer : null;

    if (!this.isProving || !this.state.marks.some(pending)) {
      return this;
    }

    return this.with({
      marks: this.state.marks.map((each): ProposalMark =>
        !pending(each)
          ? each
          : marks
            ? { run: each.run, position: each.position, state: 'marked', marks }
            : { run: each.run, position: each.position, state: 'failed' },
      ),
    });
  }

  // Both readings come from the runs it could mark, so its before replaces the calibration's; the reading is of the changes it takes.
  proposed(
    reading: Reading,
    effects: readonly ClaimEffect[],
    standard: CalibrationStandard,
    pullRequestId: ConfigPullRequestId,
    at: Date,
  ): JudgeProposal {
    this.mustProve();

    const taken = this.with({ effects });

    if (!taken.movesTowardLive(reading, standard)) {
      throw new InconsistentStateError(
        HOLDER,
        'is proposed only when it moves the reading toward live',
      );
    }

    return taken.with({
      stage: 'proposed',
      ...reading,
      pullRequestId,
      concludedAt: at,
    });
  }

  declinedAs(
    reason: JudgeProposalDecline,
    reading: Reading | null,
    at: Date,
    effects: readonly ClaimEffect[] = [],
  ): JudgeProposal {
    this.mustProve();

    return this.with({
      stage: 'declined',
      declined: reason,
      ...reading,
      effects,
      concludedAt: at,
    });
  }

  delete(): JudgeProposal {
    return new JudgeProposal(this.state, true);
  }

  private mustProve(): void {
    if (!this.isProving) {
      throw new InconsistentStateError(HOLDER, 'concludes only once');
    }
  }

  private with(part: Partial<State>): JudgeProposal {
    return JudgeProposal.rehydrate({ ...this.state, ...part });
  }
}
