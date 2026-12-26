import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { NoHeldJudgeProposalError } from '@replays/domain/exceptions/no-held-judge-proposal.error';
import { BlindLooseningHold } from '@replays/domain/services/blind-loosening-hold';
import {
  type ClaimEffect,
  type ClaimRef,
  provesWith,
  sameRef,
} from '@replays/domain/services/claim-change-selection';
import type { SelfAgreementReading } from '@replays/domain/services/judge-self-agreement';
import type {
  AddedMarks,
  ClaimSetChange,
} from '@replays/domain/services/rejudged-calibration';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import {
  type DeclinedJudgeClaim,
  declinedClaimResultOf,
} from '@replays/domain/value-objects/declined-judge-claim';
import type { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import type { ProposalMarkIndex } from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// held: proved, but it loosens the judge and read no work people sent back (R11-P3-20); released: a later reading read that side, or a newer hold at the station replaced it.
export const JUDGE_PROPOSAL_STAGES = [
  'proving',
  'proposed',
  'declined',
  'held',
  'released',
] as const;

export type JudgeProposalStage = (typeof JUDGE_PROPOSAL_STAGES)[number];

// proof: Spotlight proves the change on replays before it proposes it. draft: a person takes what Spotlight drafted, unproved (R11-P2-93, R11-P2-97).
export const JUDGE_PROPOSAL_ORIGINS = ['proof', 'draft'] as const;

export type JudgeProposalOrigin = (typeof JUDGE_PROPOSAL_ORIGINS)[number];

// unjudged: too few of its marks came in to say, or the station's live config is no longer the one it was proved against.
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

// A claim the judge marks differently when it judges the same run twice, with a rewrite that says what decides it.
export interface TightenedClaim {
  readonly claim: string;
  readonly rewrite: string;
  readonly flipped: number;
}

// A claim replays of accepted work failed on, loosened to hold only where the task asks for it, with the judge's reasons for failing it; only a person's draft takes one (R11-P2-97).
export interface LoosenedClaim {
  readonly claim: string;
  readonly rewrite: string;
  readonly failed: number;
  readonly reasons: readonly string[];
}

// Each run is marked once, or twice where the proposal rewrites claims; mark tells which.
export type ProposalMark = {
  readonly run: string;
  readonly position: number;
  readonly mark: ProposalMarkIndex;
} & (
  | { readonly state: 'pending' | 'failed' }
  | { readonly state: 'marked'; readonly marks: AddedMarks }
);

export interface Reading {
  readonly before: CalibrationFigures;
  readonly after: CalibrationFigures;
  readonly agreement?: SelfAgreementReading | null;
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
  readonly origin: JudgeProposalOrigin;
  // What the proposal was made from; the station gets one proposal for each.
  readonly evidence: string;
  readonly claims: readonly string[];
  readonly passThreshold: number;
  readonly mustHold: readonly string[];
  readonly added: readonly AddedClaim[];
  readonly removed: readonly RemovedClaim[];
  readonly kept: readonly KeptClaim[];
  readonly hardened: readonly HardenedClaim[];
  readonly tightened: readonly TightenedClaim[];
  readonly loosened: readonly LoosenedClaim[];
  readonly marks: readonly ProposalMark[];
  // Each change read alone, once concluded; empty before, or on proposals made before changes were read one by one.
  readonly effects: readonly ClaimEffect[];
  readonly estimate: Money;
  readonly stage: JudgeProposalStage;
  readonly before: CalibrationFigures;
  readonly after: CalibrationFigures | null;
  // How often the judge agreed with itself, read where the proposal rewrites claims.
  readonly agreement: SelfAgreementReading | null;
  readonly declined: JudgeProposalDecline | null;
  readonly pullRequestId: ConfigPullRequestId | null;
  readonly createdAt: Date;
  readonly concludedAt: Date | null;
  readonly version: number;
}

const HOLDER = 'judge proposal';

const changesOf = (
  state: Pick<
    State,
    'added' | 'hardened' | 'removed' | 'tightened' | 'loosened'
  >,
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
  ...state.tightened.map((each) => ({
    claim: each.claim,
    change: 'tighten' as const,
  })),
  ...state.loosened.map((each) => ({
    claim: each.claim,
    change: 'loosen' as const,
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

// Every change until the proposal concluded on which it takes.
const takenOf = (
  state: Pick<
    State,
    'added' | 'hardened' | 'removed' | 'tightened' | 'loosened' | 'effects'
  >,
): readonly ClaimRef[] =>
  changesOf(state).filter(
    (change) =>
      state.effects.find((each) => sameRef(each, change))?.taken ??
      state.effects.length === 0,
  );

const readOf = (
  reading: Reading,
): Pick<State, 'before' | 'after' | 'agreement'> => ({
  before: reading.before,
  after: reading.after,
  agreement: reading.agreement ?? null,
});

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
      | 'origin'
      | 'loosened'
      | 'marks'
      | 'effects'
      | 'stage'
      | 'after'
      | 'agreement'
      | 'declined'
      | 'pullRequestId'
      | 'concludedAt'
      | 'version'
    > & {
      // judgedTwice: a run the judge judged twice, marked twice where the proposal rewrites claims.
      readonly toMark: readonly {
        run: RunId;
        position: number;
        judgedTwice?: boolean;
      }[];
    },
  ): JudgeProposal {
    const { toMark, ...rest } = input;
    const pending =
      (mark: ProposalMarkIndex) =>
      (each: (typeof toMark)[number]): ProposalMark => ({
        run: each.run.value,
        position: each.position,
        mark,
        state: 'pending',
      });

    return JudgeProposal.rehydrate({
      ...rest,
      origin: 'proof',
      loosened: [],
      marks:
        input.added.length + input.tightened.length > 0
          ? [
              ...toMark.map(pending(0)),
              // A rewrite is marked twice, to read whether the judge agrees with itself on it.
              ...(input.tightened.length > 0
                ? toMark
                    .filter((each) => each.judgedTwice === true)
                    .map(pending(1))
                : []),
            ]
          : [],
      effects: [],
      stage: 'proving',
      after: null,
      agreement: null,
      declined: null,
      pullRequestId: null,
      concludedAt: null,
      version: 0,
    });
  }

  // A person takes what Spotlight drafted from a reading off live, unproved: it concludes proposed with its config pull request, and no reading after (R11-P2-93, R11-P2-97).
  static draft(
    input: Pick<
      State,
      | 'id'
      | 'station'
      | 'stationKey'
      | 'setId'
      | 'replayId'
      | 'seedCandidateId'
      | 'fingerprint'
      | 'rubricVersion'
      | 'evidence'
      | 'claims'
      | 'passThreshold'
      | 'mustHold'
      | 'added'
      | 'loosened'
      | 'before'
      | 'pullRequestId'
    > & { readonly currency: string; readonly at: Date },
  ): JudgeProposal {
    const { currency, at, ...rest } = input;

    return JudgeProposal.rehydrate({
      ...rest,
      origin: 'draft',
      removed: [],
      kept: [],
      hardened: [],
      tightened: [],
      marks: [],
      effects: [],
      estimate: Money.of(0, currency),
      stage: 'proposed',
      after: null,
      agreement: null,
      declined: null,
      createdAt: at,
      concludedAt: at,
      version: 0,
    });
  }

  static rehydrate(state: State): JudgeProposal {
    if (
      state.added.length === 0 &&
      state.removed.length === 0 &&
      state.kept.length === 0 &&
      state.hardened.length === 0 &&
      state.tightened.length === 0 &&
      state.loosened.length === 0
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
    const touched = [
      ...state.added,
      ...state.removed,
      ...state.kept,
      ...state.hardened,
    ].map((each) => each.claim);

    if (
      state.tightened.some(
        (each) =>
          !state.claims.includes(each.claim) ||
          state.claims.includes(each.rewrite) ||
          touched.includes(each.claim),
      ) ||
      new Set(state.tightened.map((each) => each.claim)).size !==
        state.tightened.length
    ) {
      throw new InconsistentStateError(
        HOLDER,
        'rewrites only claims of the judge it does not otherwise change, each once, into words the judge does not have',
      );
    }
    if (
      state.origin === 'draft' &&
      (state.stage !== 'proposed' ||
        state.after !== null ||
        state.marks.length > 0 ||
        changesOf(state).some(
          (each) => each.change !== 'add' && each.change !== 'loosen',
        ))
    ) {
      throw new InconsistentStateError(
        HOLDER,
        'as a draft, is proposed unread and unmarked, and only adds or loosens claims',
      );
    }
    if (
      state.loosened.length > 0 &&
      (state.origin !== 'draft' ||
        state.loosened.some(
          (each) =>
            !state.claims.includes(each.claim) ||
            state.mustHold.includes(each.claim) ||
            state.claims.includes(each.rewrite) ||
            touched.includes(each.claim) ||
            state.tightened.some((other) => other.claim === each.claim),
        ) ||
        new Set(state.loosened.map((each) => each.claim)).size !==
          state.loosened.length)
    ) {
      throw new InconsistentStateError(
        HOLDER,
        'loosens only in a draft, and only claims of the judge that need not hold and that it does not otherwise change, each once, into new words',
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
      (state.stage === 'proposed' || state.stage === 'held') &&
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
    if (
      state.stage === 'held' &&
      (state.after === null ||
        !BlindLooseningHold.holds(takenOf(state), {
          before: state.before,
          after: state.after,
        }))
    ) {
      throw new InconsistentStateError(
        HOLDER,
        'is held only when it loosens the judge and read no work people sent back',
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

  get tightened(): readonly TightenedClaim[] {
    return this.state.tightened;
  }

  get loosened(): readonly LoosenedClaim[] {
    return this.state.loosened;
  }

  // A person took it as Spotlight drafted it, unproved on replays.
  get isDraft(): boolean {
    return this.state.origin === 'draft';
  }

  get origin(): JudgeProposalOrigin {
    return this.state.origin;
  }

  // What each marking session asks the judge: the added claims, then the rewrites.
  get markedClaims(): readonly string[] {
    return [
      ...this.state.added.map((each) => each.claim),
      ...this.state.tightened.map((each) => each.rewrite),
    ];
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
    return takenOf(this.state).some((each) => sameRef(each, change));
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

  get takenTightened(): readonly TightenedClaim[] {
    return this.state.tightened.filter((each) =>
      this.takes({ claim: each.claim, change: 'tighten' }),
    );
  }

  get takenLoosened(): readonly LoosenedClaim[] {
    return this.state.loosened.filter((each) =>
      this.takes({ claim: each.claim, change: 'loosen' }),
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

  get agreement(): SelfAgreementReading | null {
    return this.state.agreement;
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

  get isHeld(): boolean {
    return this.state.stage === 'held';
  }

  // A claim for what people send work back for, tried on the replay of the station's current reading and declined as no better (R11-P3-17); a later reading is new evidence, so an older decline does not count.
  declinedClaimOn(
    reading: {
      readonly replayId: ReplayId;
      readonly fingerprint: StationFingerprint;
      readonly rubricVersion: RubricVersion | null;
    },
    standard: CalibrationStandard,
  ): DeclinedJudgeClaim | null {
    const { stage, declined, added, hardened, concludedAt, before, after } =
      this.state;

    return stage === 'declined' &&
      declined === 'no-better' &&
      added.length + hardened.length > 0 &&
      concludedAt !== null &&
      reading.replayId.equals(this.state.replayId) &&
      reading.fingerprint.equals(this.state.fingerprint) &&
      reading.rubricVersion === this.state.rubricVersion
      ? {
          at: concludedAt,
          claims: [...added, ...hardened].map((each) => each.claim),
          result: declinedClaimResultOf(
            before,
            after,
            standard.maxSentBackSuccess,
          ),
        }
      : null;
  }

  // The judge it was proved or drafted against is live only while the station runs that config, scored by that rubric.
  isFor(
    live: {
      readonly fingerprint: StationFingerprint;
      readonly scoring: { readonly rubricVersion: string | null };
    } | null,
  ): boolean {
    return (
      live !== null &&
      live.fingerprint.equals(this.state.fingerprint) &&
      live.scoring.rubricVersion === this.state.rubricVersion
    );
  }

  // Spotlight holds, rather than opens, a change that loosens the judge on a reading of no work people sent back (R11-P3-20).
  holdsWith(reading: Reading, effects: readonly ClaimEffect[]): boolean {
    return BlindLooseningHold.holds(
      takenOf({ ...this.state, effects }),
      reading,
    );
  }

  // The claims the judge would check: the station's without the removed ones and with the rewrites in place, then the added ones.
  get proposedClaims(): readonly string[] {
    const removed = new Set(this.takenRemoved.map((each) => each.claim));
    const rewrites = new Map(
      [...this.takenTightened, ...this.takenLoosened].map((each) => [
        each.claim,
        each.rewrite,
      ]),
    );

    return [
      ...this.state.claims
        .filter((each) => !removed.has(each))
        .map((each) => rewrites.get(each) ?? each),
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
        tightened: this.takenTightened,
        loosened: this.takenLoosened,
      }),
    ).mustHold;
  }

  // The claim set with only these changes, read on the runs marked on all the added and rewritten claims.
  changeWith(changes: readonly ClaimRef[]): ClaimSetChange {
    const { removed, mustHold, hardened, added, tightened, loosened } =
      this.state;
    const has = (claim: string, change: ClaimRef['change']): boolean =>
      changes.some((each) => sameRef(each, { claim, change }));
    const gone = new Set(
      removed
        .filter((each) => has(each.claim, 'remove'))
        .map((each) => each.claim),
    );
    const adding = added.filter((each) => has(each.claim, 'add'));
    const rewriting = tightened.filter((each) => has(each.claim, 'tighten'));
    // A loosening is never marked or judged again: a draft takes it unproved, so it changes only which claims must hold, and the re-judged claim set leaves it out.
    const loosening = loosened.filter((each) => has(each.claim, 'loosen'));
    const rewrites = new Map(
      [...rewriting, ...loosening].map((each) => [each.claim, each.rewrite]),
    );

    return {
      added: [
        ...adding.map((each) => each.claim),
        ...rewriting.map((each) => each.rewrite),
      ],
      removed: [...gone, ...rewriting.map((each) => each.claim)],
      ...(rewriting.length > 0
        ? {
            tightened: rewriting.map(({ claim, rewrite }) => ({
              claim,
              rewrite,
            })),
          }
        : {}),
      mustHold: [
        ...new Set([
          ...mustHold
            .filter((each) => !gone.has(each))
            .map((each) => rewrites.get(each) ?? each),
          ...hardened
            .filter((each) => has(each.claim, 'harden'))
            .map((each) => each.claim),
          ...adding.filter((each) => each.mustHold).map((each) => each.claim),
        ]),
      ],
      onMarkedRuns: added.length + tightened.length > 0,
    };
  }

  // The marks of the added and rewritten claims among these changes, in the order changeWith adds them.
  marksWith(
    changes: readonly ClaimRef[],
    position: number,
    mark: ProposalMarkIndex = 0,
  ): AddedMarks | null | undefined {
    const { added, tightened } = this.state;
    const chosen = (claim: string, change: ClaimRef['change']): boolean =>
      changes.some((one) => sameRef(one, { claim, change }));
    const at = [
      ...added.flatMap((each, index) =>
        chosen(each.claim, 'add') ? [index] : [],
      ),
      ...tightened.flatMap((each, index) =>
        chosen(each.claim, 'tighten') ? [added.length + index] : [],
      ),
    ];

    return marksOfSome(this.marksAt(position, mark), at);
  }

  get changesClaims(): boolean {
    return this.changes.length > 0;
  }

  get allMarked(): boolean {
    return this.state.marks.every((each) => each.state !== 'pending');
  }

  // Too few runs came back marked to read the added or rewritten claims on.
  get markedTooFew(): boolean {
    const { marks, added, tightened } = this.state;

    return (
      added.length + tightened.length > 0 &&
      marks.filter((each) => each.state === 'marked').length <
        Math.max(1, marks.length * MARKED_ENOUGH)
    );
  }

  movesTowardLive(reading: Reading, standard: CalibrationStandard): boolean {
    return provesWith(
      this.state.effects.length > 0
        ? this.state.effects.filter((each) => each.taken)
        : this.changes,
      reading,
      standard,
    );
  }

  marksAt(
    position: number,
    mark: ProposalMarkIndex = 0,
  ): AddedMarks | null | undefined {
    const found = this.state.marks.find(
      (each) => each.position === position && each.mark === mark,
    );

    if (!found) {
      return undefined;
    }

    return found.state === 'marked' ? found.marks : null;
  }

  // The marks a run is asked for, the first one first.
  marksOf(run: RunId): readonly ProposalMarkIndex[] {
    return this.state.marks
      .filter((each) => each.run === run.value)
      .map((each) => each.mark);
  }

  holds(run: RunId): boolean {
    return this.state.marks.some((each) => each.run === run.value);
  }

  // Marks that do not answer each marked claim count as failed.
  marked(
    run: RunId,
    answer: AddedMarks | null,
    mark: ProposalMarkIndex = 0,
  ): JudgeProposal {
    const pending = (each: ProposalMark): boolean =>
      each.run === run.value && each.mark === mark && each.state === 'pending';
    const marks =
      answer?.results.length === this.markedClaims.length ? answer : null;

    if (!this.isProving || !this.state.marks.some(pending)) {
      return this;
    }

    return this.with({
      marks: this.state.marks.map((each): ProposalMark => {
        const { run: at, position } = each;

        return !pending(each)
          ? each
          : marks
            ? { run: at, position, mark, state: 'marked', marks }
            : { run: at, position, mark, state: 'failed' };
      }),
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

    const taken = this.provenWith(reading, effects, standard);

    if (taken.holdsWith(reading, effects)) {
      throw new InconsistentStateError(
        HOLDER,
        'is proposed by Spotlight only when it tightens the judge or read work people sent back',
      );
    }

    return taken.with({
      stage: 'proposed',
      ...readOf(reading),
      pullRequestId,
      concludedAt: at,
    });
  }

  // Proved, but it loosens the judge and read no work people sent back: it waits for that side, or for a person.
  heldOn(
    reading: Reading,
    effects: readonly ClaimEffect[],
    standard: CalibrationStandard,
    at: Date,
  ): JudgeProposal {
    this.mustProve();

    return this.provenWith(reading, effects, standard).with({
      stage: 'held',
      ...readOf(reading),
      concludedAt: at,
    });
  }

  // A person sends the held change anyway; its pull request says the sent-back side was not read.
  sentByAPerson(pullRequestId: ConfigPullRequestId, at: Date): JudgeProposal {
    if (!this.isHeld) {
      throw new NoHeldJudgeProposalError(this.state.station.stationId);
    }

    return this.with({ stage: 'proposed', pullRequestId, concludedAt: at });
  }

  // A later reading, on another replay, that read work people sent back releases the hold; the station is then looked at afresh on it.
  releasedBy(
    later: {
      readonly replayId: ReplayId;
      readonly figures: CalibrationFigures;
    },
    at: Date,
  ): JudgeProposal {
    return this.isHeld &&
      !later.replayId.equals(this.state.replayId) &&
      BlindLooseningHold.releasedBy(later.figures)
      ? this.with({ stage: 'released', concludedAt: at })
      : this;
  }

  // Only a person proposes a change that loosens the judge and read no work people sent back: it was held before.
  private get isSentHold(): boolean {
    const { stage, before, after } = this.state;

    return (
      stage === 'proposed' &&
      after !== null &&
      BlindLooseningHold.holds(takenOf(this.state), { before, after })
    );
  }

  // A newer one at the station, held or just sent by a person, replaces this one: the station waits on one hold at a time.
  supersededBy(newer: JudgeProposal, at: Date): JudgeProposal {
    return this.isHeld &&
      (newer.isHeld || newer.isSentHold) &&
      !newer.id.equals(this.state.id) &&
      newer.station.stationId.equals(this.state.station.stationId)
      ? this.with({ stage: 'released', concludedAt: at })
      : this;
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
      ...(reading ? readOf(reading) : {}),
      effects,
      concludedAt: at,
    });
  }

  delete(): JudgeProposal {
    return new JudgeProposal(this.state, true);
  }

  private provenWith(
    reading: Reading,
    effects: readonly ClaimEffect[],
    standard: CalibrationStandard,
  ): JudgeProposal {
    const taken = this.with({ effects });

    if (!taken.movesTowardLive(reading, standard)) {
      throw new InconsistentStateError(
        HOLDER,
        'is proposed only when it moves the reading toward live, or makes the judge agree with itself more often',
      );
    }

    return taken;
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
