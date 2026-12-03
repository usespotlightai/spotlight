import { ConfigChangeOutcomeClosed } from '@insights/domain/events/config-change-outcome-closed.event';
import { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import { ConfigChangeOutcomeOpened } from '@insights/domain/events/config-change-outcome-opened.event';
import { InvalidConfigChangeOutcomeError } from '@insights/domain/exceptions/invalid-config-change-outcome.error';
import { CONFIG_CHANGE_OUTCOME_LIFECYCLE } from '@insights/domain/lifecycles/config-change-outcome.lifecycle';
import {
  BASELINE_RUNS,
  baselineRunsOf,
  type MeasuredRun,
  type MeasureOutcome,
  measureOutcomesOf,
  OUTCOME_WINDOW_RUNS,
  partialOutcomesOf,
  type WindowRun,
  windowRunsOf,
} from '@insights/domain/services/change-outcome-verdicts';
import {
  CHANGE_MEASURES,
  type ClosedWindow,
  FIRST_CHANGE_MEASURES,
  type OutcomeBaseline,
  type OutcomeWindow,
} from '@insights/domain/value-objects/change-measure';
import type { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import type { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ChangedStation {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
}

export interface ConfigChange {
  readonly before: ConfigFingerprint;
  readonly after: ConfigFingerprint;
  readonly firstRunId: RunId;
  readonly tookEffectAt: Date;
}

export interface OutcomeSample {
  readonly before: readonly MeasuredRun[];
  readonly restored: readonly MeasuredRun[];
  readonly after: readonly WindowRun[];
  readonly superseded: boolean;
}

export interface PullRequestLink {
  readonly pullRequest: PullRequestUrl | null;
  readonly commit: SourceCommit | null;
  readonly lookups: number;
  readonly job: PendingJob | null;
}

export interface FoundPullRequest {
  readonly url: PullRequestUrl;
  readonly merged: boolean;
}

const LOOKUP_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000] as const;

export const MAX_LOOKUPS = LOOKUP_DELAYS_MS.length + 1;

export interface OutcomeClosing {
  readonly at: Date;
  readonly baseline: OutcomeBaseline;
  readonly measures: readonly MeasureOutcome[];
}

export type OutcomeStage = StateOf<
  OutcomeWindow,
  {
    collecting: { remeasureAt: Date | null };
    closed: OutcomeClosing;
    superseded: OutcomeClosing;
  }
>;

export type ClosedOutcome = Extract<OutcomeStage, { kind: ClosedWindow }>;

interface OutcomeParts {
  readonly id: ConfigChangeOutcomeId;
  readonly station: ChangedStation;
  readonly change: ConfigChange;
  readonly link: PullRequestLink;
  readonly collected: number;
  readonly stage: OutcomeStage;
  readonly version: number;
}

const closingOf = (stage: OutcomeStage): ClosedOutcome | null =>
  stage.kind === 'collecting' ? null : stage;

const inStartOrder = (
  one: Pick<MeasuredRun, 'beganAt' | 'runId'>,
  other: Pick<MeasuredRun, 'beganAt' | 'runId'>,
): number =>
  one.beganAt.getTime() - other.beganAt.getTime() ||
  (one.runId.value < other.runId.value ? -1 : 1);

const tookEffectBy = (
  run: Pick<MeasuredRun, 'beganAt' | 'runId'>,
  change: ConfigChange,
): boolean =>
  run.beganAt.getTime() > change.tookEffectAt.getTime() ||
  (run.beganAt.getTime() === change.tookEffectAt.getTime() &&
    run.runId.value >= change.firstRunId.value);

const isWhole = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

const consistent = (parts: OutcomeParts): OutcomeParts => {
  const { collected, link } = parts;
  const closing = closingOf(parts.stage);

  if (
    !Number.isInteger(link.lookups) ||
    link.lookups < 0 ||
    link.lookups > MAX_LOOKUPS
  ) {
    throw new InconsistentStateError(
      'config change outcome',
      `looks up its pull request 0 to ${MAX_LOOKUPS} times`,
    );
  }
  if (
    link.job !== null &&
    (link.commit === null ||
      link.pullRequest !== null ||
      link.lookups >= MAX_LOOKUPS)
  ) {
    throw new InconsistentStateError(
      'config change outcome',
      'looks up a pull request only for its commit, while it has none and lookups remain',
    );
  }

  if (!isWhole(collected)) {
    throw new InconsistentStateError(
      'config change outcome',
      'must count its runs in whole numbers',
    );
  }
  if (collected > OUTCOME_WINDOW_RUNS) {
    throw new InconsistentStateError(
      'config change outcome',
      `measures at most ${OUTCOME_WINDOW_RUNS} runs`,
    );
  }
  if (
    closing !== null &&
    (closing.measures.length < FIRST_CHANGE_MEASURES.length ||
      !closing.measures.every(
        (each, at) => CHANGE_MEASURES[at] === each.measure,
      ))
  ) {
    throw new InconsistentStateError(
      'config change outcome',
      'closes with one outcome for each measure it had when it closed, in their order',
    );
  }
  if (
    closing?.kind === 'closed' &&
    (collected !== OUTCOME_WINDOW_RUNS ||
      closing.measures.some(
        (each) =>
          (each.verdict === null) !== (each.difference === null) ||
          (each.verdict === null) !== (each.uncompared !== null) ||
          each.uncompared === 'superseded',
      ))
  ) {
    throw new InconsistentStateError(
      'config change outcome',
      'closes over its whole window with a verdict for each measure it compared, and the cause for one it could not',
    );
  }
  if (
    closing?.kind === 'superseded' &&
    (collected >= OUTCOME_WINDOW_RUNS ||
      closing.measures.some(
        (each) =>
          each.verdict !== null ||
          each.difference !== null ||
          each.uncompared !== 'superseded',
      ))
  ) {
    throw new InconsistentStateError(
      'config change outcome',
      'is superseded only before its window is full, and then gives no verdict',
    );
  }

  return parts;
};

export class ConfigChangeOutcome
  extends EventRecorder
  implements HasPendingJob<ConfigChangeOutcome>
{
  private deleted = false;

  private constructor(private readonly parts: OutcomeParts) {
    super();
  }

  static opened(input: {
    id: ConfigChangeOutcomeId;
    station: ChangedStation;
    change: ConfigChange;
    pullRequest: PullRequestUrl | null;
    commit: SourceCommit | null;
  }): ConfigChangeOutcome {
    if (input.change.before === input.change.after) {
      throw new InvalidConfigChangeOutcomeError(
        'needs a config before the change other than the one after it',
      );
    }

    const opened = new ConfigChangeOutcome({
      id: input.id,
      station: input.station,
      change: input.change,
      link: {
        pullRequest: input.pullRequest,
        commit: input.commit,
        lookups: 0,
        job:
          input.pullRequest === null && input.commit !== null
            ? PendingJob.fresh()
            : null,
      },
      collected: 0,
      stage: { kind: 'collecting', remeasureAt: null },
      version: 0,
    });

    opened.record(
      new ConfigChangeOutcomeOpened(
        input.id,
        input.station.workspaceId,
        input.station.teamId,
        input.station.stationId,
      ),
    );

    return opened;
  }

  static rehydrate(parts: OutcomeParts): ConfigChangeOutcome {
    return new ConfigChangeOutcome(consistent(parts));
  }

  get id(): ConfigChangeOutcomeId {
    return this.parts.id;
  }

  get station(): ChangedStation {
    return this.parts.station;
  }

  get change(): ConfigChange {
    return this.parts.change;
  }

  get pullRequest(): PullRequestUrl | null {
    return this.parts.link.pullRequest;
  }

  get link(): PullRequestLink {
    return this.parts.link;
  }

  get settled(): boolean {
    return this.parts.link.job === null;
  }

  get hasPendingJob(): boolean {
    return this.parts.link.job !== null;
  }

  get jobExhausted(): boolean {
    return this.parts.link.job?.exhausted ?? false;
  }

  get collected(): number {
    return this.parts.collected;
  }

  get stage(): OutcomeStage {
    return this.parts.stage;
  }

  get closing(): ClosedOutcome | null {
    return closingOf(this.parts.stage);
  }

  get version(): number {
    return this.parts.version;
  }

  get remeasureAt(): Date | null {
    const { stage } = this.parts;

    return stage.kind === 'collecting' ? stage.remeasureAt : null;
  }

  get window(): OutcomeWindow {
    return this.parts.stage.kind;
  }

  get worse(): boolean {
    return (
      this.closing?.measures.some((each) => each.verdict === 'worse') ?? false
    );
  }

  get isDeleted(): boolean {
    return this.deleted;
  }

  measured(sample: OutcomeSample, at: Date): ConfigChangeOutcome {
    const { stage } = this.parts;

    if (stage.kind !== 'collecting') {
      return this;
    }

    const { change } = this.parts;
    const window = windowRunsOf(
      sample.after
        .filter((run) => tookEffectBy(run, change))
        .sort(inStartOrder),
    );
    const after = window.measured;
    const lastBefore = (runs: readonly MeasuredRun[]) =>
      runs
        .filter((run) => !tookEffectBy(run, change))
        .sort(inStartOrder)
        .slice(-BASELINE_RUNS);
    const { baseline, runs: before } = baselineRunsOf(
      lastBefore(sample.before),
      lastBefore(sample.restored),
      after,
    );
    const seed = this.parts.id.value;

    if (!window.full && !(sample.superseded && window.settled)) {
      const remeasureAt =
        sample.superseded || after.length === OUTCOME_WINDOW_RUNS
          ? window.waitsUntil
          : null;

      return after.length === this.parts.collected &&
        remeasureAt?.getTime() === stage.remeasureAt?.getTime()
        ? this
        : this.copied({
            collected: after.length,
            stage: { ...stage, remeasureAt },
          });
    }

    const closed = this.copied({
      collected: after.length,
      stage: window.full
        ? {
            kind: CONFIG_CHANGE_OUTCOME_LIFECYCLE.next('close', stage.kind),
            at,
            baseline,
            measures: measureOutcomesOf(before, after, seed),
          }
        : {
            kind: CONFIG_CHANGE_OUTCOME_LIFECYCLE.next('supersede', stage.kind),
            at,
            baseline,
            measures: partialOutcomesOf(before, after, seed),
          },
    });

    closed.record(
      new ConfigChangeOutcomeClosed(
        this.parts.id,
        this.parts.station.workspaceId,
        this.parts.station.teamId,
        this.parts.station.stationId,
        closed.worse,
      ),
    );

    return closed.settled ? closed.concluded() : closed;
  }

  linkedBy(found: readonly FoundPullRequest[], at: Date): ConfigChangeOutcome {
    if (this.parts.link.job === null) {
      return this;
    }

    const lookups = this.parts.link.lookups + 1;
    const picked = found.find((each) => each.merged) ?? firstOf(found);
    const delay = itemAt(LOOKUP_DELAYS_MS, lookups - 1);

    if (picked !== undefined || delay === undefined) {
      return this.linked(picked?.url ?? null, lookups);
    }

    return this.copied({
      link: {
        ...this.parts.link,
        lookups,
        job: PendingJob.fresh().scheduleRetryAt(new Date(at.getTime() + delay)),
      },
    });
  }

  leaseJob(now: Date): ConfigChangeOutcome {
    const { job } = this.parts.link;

    if (!job || !job.isDue(now) || job.exhausted) {
      throw new InvalidConfigChangeOutcomeError(
        'cannot look up its pull request now',
      );
    }

    return this.copied({ link: { ...this.parts.link, job: job.lease(now) } });
  }

  scheduleRetry(now: Date): ConfigChangeOutcome {
    const { job } = this.parts.link;

    return job
      ? this.copied({
          link: { ...this.parts.link, job: job.scheduleRetry(now) },
        })
      : this;
  }

  waitJob(now: Date): ConfigChangeOutcome {
    const { job } = this.parts.link;

    return job
      ? this.copied({ link: { ...this.parts.link, job: job.wait(now) } })
      : this;
  }

  deadLetter(): ConfigChangeOutcome {
    return this.parts.link.job === null
      ? this
      : this.linked(null, this.parts.link.lookups);
  }

  private linked(
    pullRequest: PullRequestUrl | null,
    lookups: number,
  ): ConfigChangeOutcome {
    const linked = this.copied({
      link: { ...this.parts.link, pullRequest, lookups, job: null },
    });

    return linked.closing ? linked.concluded() : linked;
  }

  private concluded(): ConfigChangeOutcome {
    this.record(
      new ConfigChangeOutcomeConcluded(
        this.parts.id,
        this.parts.station.workspaceId,
        this.parts.station.teamId,
        this.parts.station.stationId,
        this.worse,
      ),
    );

    return this;
  }

  startedAfter(
    before: ConfigFingerprint,
    first: { readonly runId: RunId; readonly beganAt: Date },
  ): ConfigChangeOutcome {
    const { change } = this.parts;
    const earlier =
      first.beganAt.getTime() < change.tookEffectAt.getTime() ||
      (first.beganAt.getTime() === change.tookEffectAt.getTime() &&
        first.runId.value < change.firstRunId.value);

    if (before === change.after) {
      throw new InvalidConfigChangeOutcomeError(
        'needs a config before the change other than the one after it',
      );
    }

    return this.closing || (!earlier && before === change.before)
      ? this
      : this.copied({
          change: {
            ...change,
            before,
            ...(earlier
              ? { firstRunId: first.runId, tookEffectAt: first.beganAt }
              : {}),
          },
        });
  }

  delete(): ConfigChangeOutcome {
    const deleted = this.copied({});
    deleted.deleted = true;

    return deleted;
  }

  private copied(changed: Partial<OutcomeParts>): ConfigChangeOutcome {
    const copy = new ConfigChangeOutcome(
      consistent({ ...this.parts, ...changed }),
    );

    copy.inheritEvents(this);

    return copy;
  }
}
