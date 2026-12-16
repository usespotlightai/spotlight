import type { CountWindow } from '@maintenance/application/ports/run-counts.port';
import type {
  RunMeasure,
  RunMeasuresPort,
} from '@maintenance/application/ports/run-measures.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import type { UsageDigestsPort } from '@maintenance/application/ports/usage-digests.port';
import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type { RunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { Recurrences } from '@maintenance/domain/services/config-change-verdict';
import {
  referenceCostOf,
  showsSignal,
  signalRecurrencesOf,
} from '@maintenance/domain/services/pattern-signal';
import {
  runDigestOf,
  undigestibleDigestOf,
} from '@maintenance/domain/services/run-digests';
import { CorrectedRuns } from '@maintenance/domain/value-objects/corrected-runs.vo';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type { PatternSignal } from '@maintenance/domain/value-objects/failure-mode';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// against: the live config's replays of the run's task, which a replayed run is compared with where the signal compares.
export interface SignalRunsRead {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly signal: PatternSignal;
  readonly runs: readonly {
    readonly runId: RunId;
    readonly taskId: TaskId;
    readonly against?: readonly RunId[];
  }[];
}

const FROM_JOURNAL: readonly PatternSignal['mode'][] = [
  'failing-tool-call',
  'retry-loop',
  'rediscovery',
  'wasted-order',
  'slow-setup',
];

const NO_MEASURE: RunMeasure = { context: null, cost: null };

// Journals read at once; a replay scores tens of runs.
const RUNS_AT_ONCE = 8;

// The newest runs of a window a station's recurrences are read on; a busier window is read on a sample of its latest runs.
const RECURRENCES_READ_FROM = 2_000;

// Scores runs, live or replayed, on a pattern's per-run signal: from their journals, as the usage detectors read them, from what they measured, or, for a pattern of corrections, from its corrections.
export class PatternSignals {
  constructor(
    private readonly trails: RunTrailsPort,
    private readonly measures: RunMeasuresPort,
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly digests: UsageDigestsPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // How often the station's live runs that began in each window showed the signal, per run, from their stored digests; cut when only the window's latest runs were read.
  async recurrencesAtStation(
    place: UsageRunsPlace,
    signal: PatternSignal,
    windows: readonly CountWindow[],
  ): Promise<readonly (Recurrences & { readonly cut: boolean })[]> {
    return Promise.all(
      windows.map(async (window) => {
        const { runs, cut } = await this.digests.between(place, {
          after: window.from,
          until: window.to,
          runs: RECURRENCES_READ_FROM,
        });
        const measures = FROM_JOURNAL.includes(signal.mode)
          ? new Map<string, RunMeasure>()
          : await this.measures.of(runs.map((each) => each.runId));

        return {
          ...signalRecurrencesOf(
            signal,
            runs.map((run) => ({
              run,
              ...(measures.get(run.runId.value) ?? NO_MEASURE),
            })),
          ),
          cut: cut !== null,
        };
      }),
    );
  }

  async scored(
    read: SignalRunsRead,
  ): Promise<ReadonlyMap<string, boolean | null>> {
    if (read.signal.mode === 'judged-claim') {
      return this.corrected(read, read.signal.pattern);
    }

    const fromJournal = FROM_JOURNAL.includes(read.signal.mode);
    const runIds = read.runs.map((each) => each.runId);
    const attempts = fromJournal
      ? await this.trails.recordedAttemptsOf(runIds)
      : new Map<string, readonly number[]>();
    const measures = fromJournal
      ? new Map<string, RunMeasure>()
      : await this.measures.of([
          ...new Map(
            [...runIds, ...read.runs.flatMap((each) => each.against ?? [])].map(
              (each) => [each.value, each],
            ),
          ).values(),
        ]);
    const scored = new Map<string, boolean | null>();

    for (let at = 0; at < read.runs.length; at += RUNS_AT_ONCE) {
      const batch = read.runs.slice(at, at + RUNS_AT_ONCE);
      const digests = await Promise.all(
        batch.map((each) =>
          fromJournal
            ? this.digestsOf(read, each, attempts.get(each.runId.value) ?? [])
            : Promise.resolve([]),
        ),
      );

      batch.forEach((each, place) => {
        const measure = measures.get(each.runId.value) ?? NO_MEASURE;

        scored.set(
          each.runId.value,
          showsSignal(read.signal, {
            // Only the detectors' grouping reads when a run began.
            run: { ...each, beganAt: this.clock.now() },
            digests: digests[place] ?? [],
            context: measure.context,
            cost: measure.cost,
            reference:
              each.against === undefined
                ? undefined
                : referenceCostOf(
                    each.against.map(
                      (run) => measures.get(run.value)?.cost ?? null,
                    ),
                  ),
          }),
        );
      });
    }

    return scored;
  }

  // A live run shows a pattern of corrections once one of its own corrections faults it; until then it tells nothing, as one may still come. A judge marks replayed runs instead.
  private async corrected(
    read: SignalRunsRead,
    patternId: string,
  ): Promise<ReadonlyMap<string, boolean | null>> {
    const pattern = await this.patterns.find(PatternId.of(patternId));
    const corrected =
      pattern?.workspaceId.equals(read.workspaceId) &&
      pattern.teamId.equals(read.teamId)
        ? CorrectedRuns.of(
            await this.corrections.find(
              pattern.members.map((each) => each.correctionId),
            ),
          )
        : CorrectedRuns.NONE;

    return new Map(
      read.runs.map((each) => [
        each.runId.value,
        corrected.has(each.runId) ? true : null,
      ]),
    );
  }

  private async digestsOf(
    read: SignalRunsRead,
    run: { readonly runId: RunId; readonly taskId: TaskId },
    attempts: readonly number[],
  ): Promise<RunDigest[]> {
    const digests: RunDigest[] = [];

    for (const attempt of attempts) {
      const now = this.clock.now();
      const recorded = {
        runId: run.runId,
        attempt,
        workspaceId: read.workspaceId,
        teamId: read.teamId,
        taskId: run.taskId,
        recordedAt: now,
      };
      const digesting = { digestedAt: now, shape: DIGEST_SHAPE };

      try {
        const trail = await this.trails.trailOf(run.runId, attempt);

        digests.push(
          runDigestOf(
            { ...recorded, trail: trail.kind === 'read' ? trail.trail : null },
            digesting,
          ),
        );
      } catch (error) {
        this.logger.warn(
          { err: error, runId: run.runId.value, attempt },
          'Spotlight cannot read this run attempt for a pattern signal, so the run is scored without it.',
        );
        digests.push(undigestibleDigestOf(recorded, digesting));
      }
    }

    return digests;
  }
}
