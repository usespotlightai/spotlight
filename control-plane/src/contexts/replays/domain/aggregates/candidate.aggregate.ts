import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import {
  type CandidateKind,
  isLiveKind,
  isOracleKind,
} from '@replays/domain/value-objects/candidate-kind';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import type { KeptFinding } from '@replays/domain/value-objects/hiding-finding';
import type { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import type { PlannedLine } from '@replays/domain/value-objects/planned-line.vo';
import { PlannedMemorySets } from '@replays/domain/value-objects/planned-memory-sets.vo';
import type { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayedCandidate } from '@replays/domain/value-objects/replayed-candidate.vo';
import { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { ScoringHash } from '@replays/domain/value-objects/scoring-hash.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SeedCandidate } from '@replays/domain/value-objects/seed-candidate.vo';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import type { StationPath } from '@replays/domain/value-objects/station-path.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface State {
  readonly id: CandidateId;
  readonly station: ReplayedStation;
  readonly address: StationPath;
  readonly name: CandidateName;
  readonly kind: CandidateKind;
  readonly block: StationBlock;
  readonly fingerprint: StationFingerprint;
  readonly hashes: StationHashes;
  readonly scoring: CandidateScoring;
  readonly changedFrom: StationChanges;
  readonly line: PlannedLine | null;
  readonly hooks: ReplayedHooks;
  readonly memories: PlannedMemorySets;
  readonly search: CandidateSearch | null;
  readonly ref: PlannedRef | null;
  readonly createdAt: Date;
  readonly version: number;
}

export interface CandidateSearch {
  readonly searchId: SearchId;
  readonly iteration: number;
  readonly hypothesis: Hypothesis;
  readonly hiding: readonly KeptFinding[];
}

interface Proposal {
  readonly id: CandidateId;
  readonly station: ReplayedStation;
  readonly address: StationPath;
  readonly block: StationBlock;
  readonly fingerprint: StationFingerprint;
  readonly hashes: StationHashes;
  readonly scoring: CandidateScoring;
  readonly at: Date;
}

export class Candidate extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static live(input: Proposal): Candidate {
    return Candidate.make(
      input,
      CandidateName.live(input.at),
      'live',
      StationChanges.none(input.fingerprint),
    );
  }

  static fromSearch(
    input: Proposal & {
      name: string;
      changedFrom: StationChanges;
      search: CandidateSearch;
    },
  ): Candidate {
    if (
      !Number.isInteger(input.search.iteration) ||
      input.search.iteration < 1
    ) {
      throw new InvalidCandidateError(
        'from a search must name its iteration, from 1',
      );
    }

    return Candidate.make(
      input,
      CandidateName.searched(input.name),
      'searched',
      input.changedFrom,
      { search: input.search },
    );
  }

  static oracleOf(
    live: Candidate,
    input: { id: CandidateId; at: Date },
  ): Candidate {
    if (!live.isLive) {
      throw new InvalidCandidateError(
        'handed the answer must replay the live config',
      );
    }

    return Candidate.make(
      {
        id: input.id,
        station: live.station,
        address: live.stationPath,
        block: live.block,
        fingerprint: live.fingerprint,
        hashes: live.hashes,
        scoring: live.scoring,
        at: input.at,
      },
      CandidateName.oracle(input.at),
      'oracle',
      StationChanges.none(live.fingerprint),
    );
  }

  static plan(
    input: Proposal & {
      changedFrom: StationChanges;
      ref: PlannedRef;
      line: PlannedLine | null;
      hooks: ReplayedHooks;
      memories?: PlannedMemorySets;
    },
  ): Candidate {
    return Candidate.make(
      input,
      CandidateName.planned(input.ref.label, input.at),
      'planned',
      input.changedFrom,
      {
        ref: input.ref,
        line: input.line,
        hooks: input.hooks,
        memories: input.memories,
      },
    );
  }

  private static make(
    input: Proposal,
    name: CandidateName,
    kind: CandidateKind,
    changedFrom: StationChanges,
    origin: Partial<
      Pick<State, 'search' | 'ref' | 'line' | 'hooks' | 'memories'>
    > = {},
  ): Candidate {
    if (input.block.key !== input.address.stationKey) {
      throw new InvalidCandidateError(
        `must keep station key ${input.address.stationKey}`,
      );
    }

    return new Candidate({
      id: input.id,
      station: input.station,
      address: input.address,
      name,
      kind,
      block: input.block,
      fingerprint: input.fingerprint,
      hashes: input.hashes,
      scoring: input.scoring,
      changedFrom,
      line: origin.line ?? null,
      hooks: origin.hooks ?? ReplayedHooks.none(),
      memories: origin.memories ?? PlannedMemorySets.none(),
      search: origin.search ?? null,
      ref: origin.ref ?? null,
      createdAt: input.at,
      version: 0,
    });
  }

  static rehydrate(state: State): Candidate {
    if ((state.kind === 'searched') !== (state.search !== null)) {
      throw new InconsistentStateError(
        'candidate',
        'names the search that found it when, and only when, a search did',
      );
    }
    if (state.line !== null && state.kind !== 'planned') {
      throw new InconsistentStateError(
        'candidate',
        'plans its line’s repositories only when it checks a planned change',
      );
    }
    if (!state.hooks.isEmpty && state.kind !== 'planned') {
      throw new InconsistentStateError(
        'candidate',
        'replays planned hooks only when it checks a planned change',
      );
    }
    if (!state.memories.isEmpty && state.kind !== 'planned') {
      throw new InconsistentStateError(
        'candidate',
        'briefs its runs with planned memories only when it checks a planned change',
      );
    }
    if ((state.kind === 'planned') !== (state.ref !== null)) {
      throw new InconsistentStateError(
        'candidate',
        'names the change it checks when, and only when, it checks one',
      );
    }

    return new Candidate(state);
  }

  get id(): CandidateId {
    return this.state.id;
  }

  get station(): ReplayedStation {
    return this.state.station;
  }

  get workspaceId(): WorkspaceId {
    return this.state.station.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.station.teamId;
  }

  get stationPath(): StationPath {
    return this.state.address;
  }

  get stationKey(): string {
    return this.state.address.stationKey;
  }

  get name(): CandidateName {
    return this.state.name;
  }

  get kind(): CandidateKind {
    return this.state.kind;
  }

  get isLive(): boolean {
    return isLiveKind(this.state.kind);
  }

  get isOracle(): boolean {
    return isOracleKind(this.state.kind);
  }

  get basedOn(): StationFingerprint {
    return this.state.changedFrom.from;
  }

  isStaleAgainst(live: StationFingerprint | null): boolean {
    return live === null || !this.basedOn.equals(live);
  }

  get search(): CandidateSearch | null {
    return this.state.search;
  }

  get ref(): PlannedRef | null {
    return this.state.ref;
  }

  get block(): StationBlock {
    return this.state.block;
  }

  get scoring(): CandidateScoring {
    return this.state.scoring;
  }

  get judge(): JudgeCriteria {
    return this.state.scoring.judge;
  }

  get rubricVersion(): RubricVersion | null {
    return this.state.scoring.rubricVersion;
  }

  get checksChanges(): boolean {
    return this.state.scoring.checksChanges;
  }

  get fingerprint(): StationFingerprint {
    return this.state.fingerprint;
  }

  get hashes(): StationHashes {
    return this.state.hashes;
  }

  get scoringHash(): ScoringHash {
    return this.state.hashes.scoring;
  }

  get line(): PlannedLine | null {
    return this.state.line;
  }

  get hooks(): ReplayedHooks {
    return this.state.hooks;
  }

  get memories(): PlannedMemorySets {
    return this.state.memories;
  }

  get changedFrom(): StationChanges {
    return this.state.changedFrom;
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  get version(): number {
    return this.state.version;
  }

  delete(): Candidate {
    const deleted = new Candidate(this.state, true);

    deleted.inheritEvents(this);

    return deleted;
  }

  isFor(stationId: StationId): boolean {
    return this.state.station.stationId.equals(stationId);
  }

  get asReplayed(): ReplayedCandidate {
    return ReplayedCandidate.of({
      id: this.state.id,
      stationId: this.state.station.stationId,
      isLive: this.isLive,
      isOracle: this.isOracle,
      checksChanges: this.checksChanges,
      rubricVersion: this.rubricVersion,
      scoringHash: this.scoringHash,
      basedOn: this.basedOn,
    });
  }

  get asSeed(): SeedCandidate {
    return SeedCandidate.of({
      id: this.state.id,
      stationId: this.state.station.stationId,
      isLive: this.isLive,
      fingerprint: this.fingerprint,
    });
  }
}
