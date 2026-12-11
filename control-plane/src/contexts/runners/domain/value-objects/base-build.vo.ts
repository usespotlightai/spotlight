import { BaseBuildEndedError } from '@runners/domain/exceptions/base-build-ended.error';
import { InvalidBaseBuildError } from '@runners/domain/exceptions/invalid-base-build.error';
import { spokenDuration } from '@runners/domain/services/spoken-duration';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { cut } from '@shared-kernel/domain/cut';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { repositoryNameKey } from '@shared-kernel/domain/services/repository-names';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';

export const BASE_BUILD_STATES = ['building', 'built', 'failed'] as const;

export type BaseBuildState = (typeof BASE_BUILD_STATES)[number];

export type BaseBuildOutcome = Exclude<BaseBuildState, 'building'>;

const BASE_STEPS = ['open', 'warm', 'snapshot', 'close'] as const;

type BaseStep = (typeof BASE_STEPS)[number];

export type BaseTimingParts = Readonly<Record<BaseStep, number | null>>;

export const BASE_BUILD_MAX_ERROR_LENGTH = 2000;

export const BASE_CLAIM_WINDOW_MS = 15 * 60_000;

export const BASE_BUILD_WINDOW_MS = 2 * 60 * 60_000;

export const BASE_NAME_REUSE_MS = 24 * 60 * 60_000;

const timingsFrom = (
  parts: Partial<BaseTimingParts>,
  refuse: (step: BaseStep) => Error,
): BaseTimingParts => {
  const each = (step: BaseStep): number | null => {
    const ms = parts[step] ?? null;

    if (ms !== null && (!Number.isSafeInteger(ms) || ms < 0)) {
      throw refuse(step);
    }

    return ms;
  };

  return {
    open: each('open'),
    warm: each('warm'),
    snapshot: each('snapshot'),
    close: each('close'),
  };
};

export class BaseTimings {
  private constructor(private readonly parts: BaseTimingParts) {}

  static none(): BaseTimings {
    return new BaseTimings({
      open: null,
      warm: null,
      snapshot: null,
      close: null,
    });
  }

  static of(parts: Partial<BaseTimingParts>): BaseTimings {
    return new BaseTimings(
      timingsFrom(
        parts,
        (step) =>
          new InvalidBaseBuildError(
            `The ${step} time of a base build must be a whole number of milliseconds, zero or more.`,
          ),
      ),
    );
  }

  static rehydrate(parts: BaseTimingParts): BaseTimings {
    return new BaseTimings(
      timingsFrom(
        parts,
        (step) =>
          new InconsistentStateError(
            'base build',
            `has a ${step} time that is not a whole number of milliseconds, zero or more`,
          ),
      ),
    );
  }

  toParts(): BaseTimingParts {
    return { ...this.parts };
  }
}

export class BaseBuildReport {
  private constructor(
    readonly outcome: BaseBuildOutcome,
    readonly error: string | null,
    readonly timings: BaseTimings,
  ) {}

  static built(timings: BaseTimings): BaseBuildReport {
    return new BaseBuildReport('built', null, timings);
  }

  static failed(error: string, timings: BaseTimings): BaseBuildReport {
    const reason = error.trim();

    if (reason.length === 0) {
      throw new InvalidBaseBuildError(
        'A failed base build needs the error that failed it.',
      );
    }

    return new BaseBuildReport(
      'failed',
      cut(reason, BASE_BUILD_MAX_ERROR_LENGTH),
      timings,
    );
  }

  static of(input: {
    outcome: BaseBuildOutcome;
    error: string | null;
    timings: BaseTimings;
  }): BaseBuildReport {
    if (input.outcome === 'failed') {
      return BaseBuildReport.failed(input.error ?? '', input.timings);
    }

    if (input.error !== null) {
      throw new InvalidBaseBuildError(
        'A built base build has no error. Send the error only with failed.',
      );
    }

    return BaseBuildReport.built(input.timings);
  }
}

interface State {
  readonly name: SnapshotName;
  readonly from: SnapshotName | null;
  readonly store: WorkingCopyStoreName;
  readonly requester: CredentialSource;
  readonly repositories: readonly Repository[];
  readonly state: BaseBuildState;
  readonly error: string | null;
  readonly timings: BaseTimings;
  readonly orderedAt: Date;
  readonly claimedAt: Date | null;
  readonly endedAt: Date | null;
}

const namingFault = (
  name: SnapshotName,
  from: SnapshotName | null,
): string | null => {
  if (name.namesAnArchive) {
    return `Base ${name.value} starts with spotlight-, which names archives. Choose another name.`;
  }

  return from?.equals(name)
    ? `Base ${name.value} cannot start from itself. Give the new base another name.`
    : null;
};

const repositoriesFault = (
  repositories: readonly Repository[],
): string | null => {
  if (repositories.length === 0) {
    return 'A base build needs at least one repository to fetch.';
  }

  const names = repositories.map((each) => repositoryNameKey(each.name));

  return new Set(names).size === names.length
    ? null
    : 'A base build names two repositories with the same name.';
};

const after = (at: Date, ms: number): Date => new Date(at.getTime() + ms);

export class BaseBuild {
  private constructor(private readonly build: State) {}

  static order(input: {
    name: SnapshotName;
    from: SnapshotName | null;
    store: WorkingCopyStoreName;
    requester: CredentialSource;
    repositories: readonly Repository[];
    at: Date;
  }): BaseBuild {
    const fault =
      namingFault(input.name, input.from) ??
      repositoriesFault(input.repositories);

    if (fault !== null) {
      throw new InvalidBaseBuildError(fault);
    }

    return new BaseBuild({
      name: input.name,
      from: input.from,
      store: input.store,
      requester: input.requester,
      repositories: [...input.repositories],
      state: 'building',
      error: null,
      timings: BaseTimings.none(),
      orderedAt: input.at,
      claimedAt: null,
      endedAt: null,
    });
  }

  static rehydrate(state: State): BaseBuild {
    if (namingFault(state.name, state.from) !== null) {
      throw new InconsistentStateError(
        'base build',
        `names an archive, or starts from itself (${state.name.value})`,
      );
    }

    if (repositoriesFault(state.repositories) !== null) {
      throw new InconsistentStateError(
        'base build',
        'fetches no repository, or two repositories with the same name',
      );
    }

    if ((state.state === 'building') !== (state.endedAt === null)) {
      throw new InconsistentStateError(
        'base build',
        'has an end time while building, or none once it ended',
      );
    }

    if ((state.state === 'failed') !== (state.error !== null)) {
      throw new InconsistentStateError(
        'base build',
        'has an error while it did not fail, or failed with none',
      );
    }

    if (
      state.error !== null &&
      (state.error.length === 0 ||
        state.error.length > BASE_BUILD_MAX_ERROR_LENGTH)
    ) {
      throw new InconsistentStateError(
        'base build',
        `has an error that is empty or longer than ${BASE_BUILD_MAX_ERROR_LENGTH} characters`,
      );
    }

    if (
      [state.orderedAt, state.claimedAt, state.endedAt].some(
        (each) => each !== null && Number.isNaN(each.getTime()),
      )
    ) {
      throw new InconsistentStateError(
        'base build',
        'has a time that is not a date',
      );
    }

    if (
      (state.claimedAt !== null && state.claimedAt < state.orderedAt) ||
      (state.endedAt !== null && state.endedAt < state.orderedAt)
    ) {
      throw new InconsistentStateError(
        'base build',
        'was taken or ended before it was ordered',
      );
    }

    return new BaseBuild({ ...state, repositories: [...state.repositories] });
  }

  static builtNamesHeldAfter(now: Date): Date {
    return new Date(now.getTime() - BASE_NAME_REUSE_MS);
  }

  get name(): SnapshotName {
    return this.build.name;
  }

  get from(): SnapshotName | null {
    return this.build.from;
  }

  get store(): WorkingCopyStoreName {
    return this.build.store;
  }

  get requester(): CredentialSource {
    return this.build.requester;
  }

  get repositories(): readonly Repository[] {
    return this.build.repositories;
  }

  get state(): BaseBuildState {
    return this.build.state;
  }

  get error(): string | null {
    return this.build.error;
  }

  get timings(): BaseTimings {
    return this.build.timings;
  }

  get orderedAt(): Date {
    return this.build.orderedAt;
  }

  get claimedAt(): Date | null {
    return this.build.claimedAt;
  }

  get endedAt(): Date | null {
    return this.build.endedAt;
  }

  get isBuilding(): boolean {
    return this.build.state === 'building';
  }

  get isClaimed(): boolean {
    return this.build.claimedAt !== null;
  }

  isOrderedBy(source: CredentialSource): boolean {
    return this.build.requester.equals(source);
  }

  builds(name: SnapshotName, store: WorkingCopyStoreName): boolean {
    return this.isBuilding && this.isNamed(name, store);
  }

  holdsNameAt(
    name: SnapshotName,
    store: WorkingCopyStoreName,
    now: Date,
  ): boolean {
    const { endedAt } = this.build;

    return (
      this.build.state === 'built' &&
      endedAt !== null &&
      endedAt > BaseBuild.builtNamesHeldAfter(now) &&
      this.isNamed(name, store)
    );
  }

  claimed(at: Date): BaseBuild {
    if (!this.isBuilding || this.isClaimed) {
      throw new InconsistentStateError(
        'base build',
        'is taken by a host after it ended, or a second time',
      );
    }

    return new BaseBuild({ ...this.build, claimedAt: at });
  }

  ended(report: BaseBuildReport, at: Date): BaseBuild {
    if (!this.isBuilding) {
      throw new BaseBuildEndedError(this.build.name.value, this.build.state);
    }

    return new BaseBuild({
      ...this.build,
      state: report.outcome,
      error: report.error,
      timings: report.timings,
      endedAt: at,
    });
  }

  at(now: Date, needs: string): BaseBuild {
    const { claimedAt, orderedAt } = this.build;

    return claimedAt === null
      ? this.timedOutAt(
          after(orderedAt, BASE_CLAIM_WINDOW_MS),
          now,
          `No host of the pool or trust took the build within ${spokenDuration(BASE_CLAIM_WINDOW_MS)}. It needs an online host with a free slot${needs}.`,
        )
      : this.timedOutAt(
          after(claimedAt, BASE_BUILD_WINDOW_MS),
          now,
          `No host reported the build within ${spokenDuration(BASE_BUILD_WINDOW_MS)} of taking it.`,
        );
  }

  private isNamed(name: SnapshotName, store: WorkingCopyStoreName): boolean {
    return this.build.name.equals(name) && this.build.store.equals(store);
  }

  private timedOutAt(deadline: Date, now: Date, why: string): BaseBuild {
    return this.isBuilding && now >= deadline
      ? this.ended(BaseBuildReport.failed(why, this.build.timings), deadline)
      : this;
  }
}
