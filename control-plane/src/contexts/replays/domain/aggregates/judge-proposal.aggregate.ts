import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import {
  type AddedMarks,
  readingMoveOf,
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
    const removed = new Set(this.state.removed.map((each) => each.claim));

    return [
      ...this.state.claims.filter((each) => !removed.has(each)),
      ...this.state.added.map((each) => each.claim),
    ];
  }

  // The claims that would hold whatever the threshold: the station's that stay, those made must-hold, and the added must-hold ones.
  get proposedMustHold(): readonly string[] {
    const { removed, mustHold, hardened, added } = this.state;
    const gone = new Set(removed.map((each) => each.claim));

    return [
      ...new Set([
        ...mustHold.filter((each) => !gone.has(each)),
        ...hardened.map((each) => each.claim),
        ...added.filter((each) => each.mustHold).map((each) => each.claim),
      ]),
    ];
  }

  get changesClaims(): boolean {
    return (
      this.state.added.length > 0 ||
      this.state.removed.length > 0 ||
      this.state.hardened.length > 0
    );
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

  // Toward live, and on the side each change is for: added and must-hold claims fail more sent-back work, removed ones pass more accepted work.
  movesTowardLive(reading: Reading, standard: CalibrationStandard): boolean {
    const move = readingMoveOf(reading.before, reading.after, standard);

    return (
      move.toward &&
      (this.state.added.length + this.state.hardened.length === 0 ||
        move.sentBackBetter) &&
      (this.state.removed.length === 0 || move.acceptedBetter)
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

  // Both readings come from the runs it could mark, so its before replaces the calibration's.
  proposed(
    reading: Reading,
    standard: CalibrationStandard,
    pullRequestId: ConfigPullRequestId,
    at: Date,
  ): JudgeProposal {
    this.mustProve();

    if (!this.movesTowardLive(reading, standard)) {
      throw new InconsistentStateError(
        HOLDER,
        'is proposed only when it moves the reading toward live',
      );
    }

    return this.with({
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
  ): JudgeProposal {
    this.mustProve();

    return this.with({
      stage: 'declined',
      declined: reason,
      ...reading,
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
