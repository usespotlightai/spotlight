import { BaseBuildEndedError } from '@runners/domain/exceptions/base-build-ended.error';
import { InvalidBaseBuildError } from '@runners/domain/exceptions/invalid-base-build.error';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { cut } from '@shared-kernel/domain/cut';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { spokenDuration } from '@shared-kernel/domain/spoken-duration';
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

export const BASE_BUILD_MOST_ERROR = 2000;

export const BASE_CLAIM_WINDOW_MS = 15 * 60_000;

export const BASE_BUILD_WINDOW_MS = 2 * 60 * 60_000;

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
    const each = (step: BaseStep): number | null => {
      const ms = parts[step] ?? null;

      if (ms !== null && (!Number.isSafeInteger(ms) || ms < 0)) {
        throw new InvalidBaseBuildError(
          `The ${step} time of a base build must be a whole number of milliseconds, zero or more.`,
        );
      }

      return ms;
    };

    return new BaseTimings({
      open: each('open'),
      warm: each('warm'),
      snapshot: each('snapshot'),
      close: each('close'),
    });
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
      cut(reason, BASE_BUILD_MOST_ERROR),
      timings,
    );
  }

  static of(input: {
    outcome: BaseBuildOutcome;
    error: string | null;
    timings: BaseTimings;
  }): BaseBuildReport {
    return input.outcome === 'built'
      ? BaseBuildReport.built(input.timings)
      : BaseBuildReport.failed(input.error ?? '', input.timings);
  }
}

interface State {
  readonly name: SnapshotName;
  readonly from: SnapshotName | null;
  readonly store: WorkingCopyStoreName;
  readonly requester: CredentialSource;
  readonly state: BaseBuildState;
  readonly error: string | null;
  readonly timings: BaseTimings;
  readonly endedAt: Date | null;
}

export class BaseBuild {
  private constructor(private readonly build: State) {}

  static order(input: {
    name: SnapshotName;
    from: SnapshotName | null;
    store: WorkingCopyStoreName;
    requester: CredentialSource;
  }): BaseBuild {
    return new BaseBuild({
      ...input,
      state: 'building',
      error: null,
      timings: BaseTimings.none(),
      endedAt: null,
    });
  }

  static rehydrate(state: State): BaseBuild {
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

    return new BaseBuild(state);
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

  get state(): BaseBuildState {
    return this.build.state;
  }

  get error(): string | null {
    return this.build.error;
  }

  get timings(): BaseTimings {
    return this.build.timings;
  }

  get endedAt(): Date | null {
    return this.build.endedAt;
  }

  get isBuilding(): boolean {
    return this.build.state === 'building';
  }

  isOrderedBy(source: CredentialSource): boolean {
    return this.build.requester.equals(source);
  }

  builds(name: SnapshotName, store: WorkingCopyStoreName): boolean {
    return (
      this.isBuilding &&
      this.build.name.equals(name) &&
      this.build.store.equals(store)
    );
  }

  holds(name: SnapshotName, store: WorkingCopyStoreName): boolean {
    return (
      this.build.state === 'built' &&
      this.build.name.equals(name) &&
      this.build.store.equals(store)
    );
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

  unclaimedAt(requestedAt: Date, now: Date, needs: string): BaseBuild {
    return this.timedOutAt(
      new Date(requestedAt.getTime() + BASE_CLAIM_WINDOW_MS),
      now,
      `No host of the pool or trust took the build within ${spokenDuration(BASE_CLAIM_WINDOW_MS)}. It needs an online host with a free slot${needs}.`,
    );
  }

  unreportedAt(claimedAt: Date, now: Date): BaseBuild {
    return this.timedOutAt(
      new Date(claimedAt.getTime() + BASE_BUILD_WINDOW_MS),
      now,
      `No host reported the build within ${spokenDuration(BASE_BUILD_WINDOW_MS)} of taking it.`,
    );
  }

  private timedOutAt(deadline: Date, now: Date, why: string): BaseBuild {
    return this.isBuilding && now >= deadline
      ? this.ended(BaseBuildReport.failed(why, this.build.timings), deadline)
      : this;
  }
}
