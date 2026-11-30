import { UsageReadCutError } from '@maintenance/application/errors/usage-read-cut.error';
import type { FailedToolCallsPort } from '@maintenance/application/ports/failed-tool-calls.port';
import type {
  HandOffsPlace,
  HandOffsPort,
} from '@maintenance/application/ports/hand-offs.port';
import type { HandedOverChecksPort } from '@maintenance/application/ports/handed-over-checks.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  UsageRunsPlace,
  UsageRunsPort,
} from '@maintenance/application/ports/usage-runs.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import {
  Pattern,
  type UsageSettling,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  CHECKS_READ,
  checksAfterHandOverFindings,
  checksAfterHandOverSettling,
  checksReadSince,
  checksTasksToName,
} from '@maintenance/domain/services/usage-detectors/checks-after-hand-over';
import {
  failingToolCallFindings,
  failingToolCallSettling,
  TOOL_CALLS_READ,
  toolCallsReadSince,
  toolCallTasksToName,
} from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import {
  HAND_OFF_READ,
  type HandOffPair,
  type HandOffRead,
  type HandOffWindow,
  handOffBounceFindings,
  handOffBounceSettling,
  handOffBouncesRead,
  handOffDetectionWindow,
  handOffSettleWindow,
} from '@maintenance/domain/services/usage-detectors/hand-off-bounce';
import {
  type SettleScope,
  settleScopeOf,
  type UsageDetection,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import { USAGE_DETECTIONS } from '@maintenance/domain/services/usage-detectors/usage-detections';
import type { SendBackReason } from '@maintenance/domain/value-objects/hand-off-run';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  isUsageRunsDetector,
  type UsageDetector,
  USAGE_RUNS_DETECTORS,
  type UsageRunsDetector,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  UsageRun,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;

interface DetectedPattern {
  readonly pattern: Pattern;
  readonly detector: UsageRunsDetector;
}

interface FixingPattern {
  readonly pattern: Pattern;
  readonly finding: UsageFinding;
  readonly progress: UsageSettlingProgress;
  readonly fixingSince: Date;
}

const STATION_TIME_DETECTORS = [
  'checks-after-hand-over',
  'failing-tool-call',
] as const;

type StationTimeDetector = (typeof STATION_TIME_DETECTORS)[number];

const isStationTimeDetector = (
  detector: UsageDetector,
): detector is StationTimeDetector =>
  STATION_TIME_DETECTORS.some((each) => each === detector);

const fixingOf = (known: readonly Pattern[]): FixingPattern[] =>
  known.flatMap((pattern) => {
    const { evidence, fixingSince } = pattern;

    return pattern.state === 'fixing' &&
      evidence.source === 'usage' &&
      evidence.settling &&
      fixingSince
      ? [
          {
            pattern,
            finding: evidence.finding,
            progress: evidence.settling,
            fixingSince,
          },
        ]
      : [];
  });

const handOffPairOf = (
  line: MaintainedLine,
  pattern: Pattern,
): HandOffPair | null => {
  const { evidence } = pattern;

  if (evidence.source !== 'usage' || evidence.detector !== 'hand-off-bounce') {
    return null;
  }

  const { subject } = evidence.finding;
  const from = line.stations.find((each) => each.id.equals(evidence.stationId));
  const to = line.stations.find((each) => each.id.value === subject);

  return from && to ? { from, to } : null;
};

export class DetectUsagePatterns implements PendingJobsPort {
  readonly name = 'Usage pattern detection';

  #sweptAt: Date | null = null;

  constructor(
    private readonly patterns: PatternRepository,
    private readonly runs: UsageRunsPort,
    private readonly handOffs: HandOffsPort,
    private readonly checks: HandedOverChecksPort,
    private readonly toolCalls: FailedToolCallsPort,
    private readonly corrections: CorrectionRepository,
    private readonly work: WorkPort,
    private readonly lines: LinesPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly reports: ErrorReportsPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (
      this.#sweptAt &&
      now.getTime() - this.#sweptAt.getTime() < SWEEP_EVERY_MS
    ) {
      return;
    }

    this.#sweptAt = now;
    await this.sweep();
  }

  async sweep(): Promise<void> {
    for (const line of await this.lines.all()) {
      await this.reported(() => this.sweptLine(line));
    }
  }

  private async reported(work: () => Promise<void>): Promise<void> {
    await work().catch((error: unknown) => {
      if (!(error instanceof PatternVersionConflictError)) {
        this.reports.report(error, { source: this.name });
      }
    });
  }

  private async sweptLine(line: MaintainedLine): Promise<void> {
    const known = new Map<string, readonly DetectedPattern[]>();
    const handOffs: Pattern[] = [];
    const byTime: Record<StationTimeDetector, Map<string, Pattern[]>> = {
      'checks-after-hand-over': new Map(),
      'failing-tool-call': new Map(),
    };

    for (const pattern of await this.patterns.ofLine(line.id)) {
      const { evidence } = pattern;

      if (evidence.source !== 'usage') {
        continue;
      }

      const { detector } = evidence;

      const onLine = line.stations.some((each) =>
        each.id.equals(evidence.stationId),
      );

      if (isStationTimeDetector(detector)) {
        const known = byTime[detector];

        if (onLine) {
          known.set(evidence.stationId.value, [
            ...(known.get(evidence.stationId.value) ?? []),
            pattern,
          ]);
        } else {
          await this.reported(() => this.patterns.save(pattern.withdrawn()));
        }
      } else if (!isUsageRunsDetector(detector)) {
        if (handOffPairOf(line, pattern)) {
          handOffs.push(pattern);
        } else {
          await this.reported(() => this.patterns.save(pattern.withdrawn()));
        }
      } else if (onLine) {
        known.set(evidence.stationId.value, [
          ...(known.get(evidence.stationId.value) ?? []),
          { pattern, detector },
        ]);
      } else {
        await this.reported(() => this.patterns.save(pattern.withdrawn()));
      }
    }

    for (const station of line.stations) {
      await this.reported(() =>
        this.sweptStation(line, station, known.get(station.id.value) ?? []),
      );
      await this.reported(() =>
        this.sweptChecks(
          line,
          station,
          byTime['checks-after-hand-over'].get(station.id.value) ?? [],
        ),
      );
      await this.reported(() =>
        this.sweptToolCalls(
          line,
          station,
          byTime['failing-tool-call'].get(station.id.value) ?? [],
        ),
      );
    }

    await this.reported(() => this.handOffsSwept(line, handOffs));
  }

  private async handOffsSwept(
    line: MaintainedLine,
    known: readonly Pattern[],
  ): Promise<void> {
    const now = this.clock.now();

    for (const pattern of known) {
      if (pattern.state === 'fixing') {
        await this.reported(() => this.handOffSettled(line, pattern, now));
      }
    }

    const window = handOffDetectionWindow(now);
    const reads: HandOffRead[] = [];

    for (const station of line.stations) {
      reads.push(await this.handOffRead(line, station.id, window));
    }

    const detected = handOffBounceFindings({
      stations: line.stations,
      reads,
      reasons: await this.reasonsOf(reads),
      now,
    });

    await this.measuredAndAdded({
      line,
      known,
      measures: (pattern) => {
        const pair = handOffPairOf(line, pattern);

        return (
          pattern.state !== 'fixing' &&
          pair !== null &&
          !detected.unmeasured.some((each) => each.equals(pair.to.id))
        );
      },
      findings: detected.findings,
      now,
    });
  }

  private async measuredAndAdded(input: {
    line: MaintainedLine;
    known: readonly Pattern[];
    measures: (pattern: Pattern) => boolean;
    findings: readonly UsageFinding[];
    now: Date;
  }): Promise<void> {
    const { line, known, now } = input;
    const findings = new Map(
      input.findings.map((each) => [each.key, each] as const),
    );

    for (const pattern of known.filter(input.measures)) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          pattern.measured(
            findings.get(pattern.key) ?? null,
            now,
            line.enabled,
          ),
        ),
      );
    }

    for (const finding of findings.values()) {
      if (!known.some((each) => each.key === finding.key)) {
        await this.reported(() =>
          this.patterns.add(
            Pattern.ofFinding({
              ...this.placeOf(line),
              finding,
              now,
              surfaces: line.enabled,
            }),
          ),
        );
      }
    }
  }

  private async handOffRead(
    line: MaintainedLine,
    to: StationId,
    window: HandOffWindow,
  ): Promise<HandOffRead> {
    const place = this.handOffsPlaceOf(line);
    const sentBack = await this.handOffs.sentBack(place, {
      stationId: to,
      ...window,
      cap: HAND_OFF_READ.sentBackCap,
    });

    if (sentBack.cut) {
      return this.cut(line, to, HAND_OFF_READ.sentBackCap);
    }

    const ofTasks = await this.handOffs.ofTasks(place, {
      taskIds: [
        ...new Map(
          sentBack.runs.map((each) => [each.taskId.value, each.taskId]),
        ).values(),
      ],
      cap: HAND_OFF_READ.taskRunsCap,
    });

    return ofTasks.cut
      ? this.cut(line, to, HAND_OFF_READ.taskRunsCap)
      : { kind: 'read', to, runs: ofTasks.runs };
  }

  private cut(line: MaintainedLine, to: StationId, cap: number): HandOffRead {
    this.reportedCut({
      line,
      detector: 'hand-off-bounce',
      stationId: to,
      cap: { most: cap, of: 'runs' },
    });

    return { kind: 'cut', to };
  }

  private reportedCut(input: {
    line: MaintainedLine;
    detector: UsageDetector;
    stationId: StationId;
    cap: { readonly most: number; readonly of: string };
  }): void {
    const { line } = input;

    this.reports.report(
      new UsageReadCutError({
        detector: input.detector,
        lineId: line.id.value,
        stationId: input.stationId.value,
        cap: input.cap,
      }),
      {
        source: this.name,
        workspaceId: line.workspaceId.value,
        teamId: line.teamId.value,
      },
    );
  }

  private async handOffSettled(
    line: MaintainedLine,
    pattern: Pattern,
    now: Date,
  ): Promise<void> {
    const { evidence, fixingSince } = pattern;
    const pair = handOffPairOf(line, pattern);

    if (
      !pair ||
      !fixingSince ||
      evidence.source !== 'usage' ||
      !evidence.settling
    ) {
      return;
    }

    const read = await this.handOffRead(
      line,
      pair.to.id,
      handOffSettleWindow({ fixingSince, now }),
    );

    await this.savedWhenChanged(
      pattern,
      pattern.settledBy(
        handOffBounceSettling({
          pair,
          read,
          reasons: await this.reasonsOf([read]),
          progress: evidence.settling,
          fixingSince,
          now,
        }),
        now,
      ),
    );
  }

  private async reasonsOf(
    reads: readonly HandOffRead[],
  ): Promise<SendBackReason[]> {
    const bounced = handOffBouncesRead(reads);
    const taskIds = [
      ...new Map(
        bounced.map((each) => [each.taskId.value, each.taskId]),
      ).values(),
    ];

    if (taskIds.length === 0) {
      return [];
    }

    return (await this.corrections.ofTasks(taskIds)).flatMap((each) =>
      each.source === 'sent-back' &&
      each.text !== null &&
      bounced.some((bounce) => bounce.runId.equals(each.runId))
        ? [{ runId: each.runId, text: each.text }]
        : [],
    );
  }

  private handOffsPlaceOf(line: MaintainedLine): HandOffsPlace {
    return {
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      lineId: line.id,
    };
  }

  private async sweptChecks(
    line: MaintainedLine,
    station: UsageStation,
    known: readonly Pattern[],
  ): Promise<void> {
    const place = {
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      stationId: station.id,
    };
    const now = this.clock.now();
    const fixing = fixingOf(known);
    const read = await this.checks.failedBetween(place, {
      after: checksReadSince(
        now,
        fixing.map((each) => each.fixingSince),
      ),
      until: now,
      ...CHECKS_READ,
    });

    if (read.kind === 'cut') {
      this.reportedCut({
        line,
        detector: 'checks-after-hand-over',
        stationId: station.id,
        cap: read.cap,
      });
    }
    const names = await this.work.taskNames(
      checksTasksToName({
        read,
        now,
        settling: fixing.map((each) => ({
          subject: each.finding.subject,
          fixingSince: each.fixingSince,
        })),
      }).map((each) => TaskId.of(each)),
    );

    for (const { pattern, finding, progress, fixingSince } of fixing) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          pattern.settledBy(
            checksAfterHandOverSettling({
              station,
              read,
              names,
              finding,
              progress,
              fixingSince,
              now,
            }),
            now,
          ),
        ),
      );
    }

    const detected = checksAfterHandOverFindings({
      station,
      read,
      names,
      now,
    });

    if (detected.kind === 'unmeasured') {
      return;
    }

    await this.measuredAndAdded({
      line,
      known,
      measures: (pattern) => pattern.state !== 'fixing',
      findings: detected.findings,
      now,
    });
  }

  private async sweptToolCalls(
    line: MaintainedLine,
    station: UsageStation,
    known: readonly Pattern[],
  ): Promise<void> {
    const now = this.clock.now();
    const fixing = fixingOf(known);
    const read = await this.toolCalls.failedBetween(
      {
        workspaceId: line.workspaceId,
        teamId: line.teamId,
        stationId: station.id,
      },
      {
        after: toolCallsReadSince(
          now,
          fixing.map((each) => each.fixingSince),
        ),
        until: now,
        ...TOOL_CALLS_READ,
      },
    );

    if (read.kind === 'cut') {
      this.reportedCut({
        line,
        detector: 'failing-tool-call',
        stationId: station.id,
        cap: read.cap,
      });
    }

    const names = await this.work.taskNames(
      toolCallTasksToName({
        read,
        now,
        settling: fixing.map((each) => ({
          subject: each.finding.subject,
          fixingSince: each.fixingSince,
        })),
      }).map((each) => TaskId.of(each)),
    );

    for (const { pattern, finding, progress, fixingSince } of fixing) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          pattern.settledBy(
            failingToolCallSettling({
              station,
              read,
              names,
              finding,
              progress,
              fixingSince,
              now,
            }),
            now,
          ),
        ),
      );
    }

    const detected = failingToolCallFindings({ station, read, names, now });

    if (detected.kind === 'measured') {
      await this.measuredAndAdded({
        line,
        known,
        measures: (pattern) => pattern.state !== 'fixing',
        findings: detected.findings,
        now,
      });
    }
  }

  private async sweptStation(
    line: MaintainedLine,
    station: UsageStation,
    known: readonly DetectedPattern[],
  ): Promise<void> {
    const place = {
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      stationId: station.id,
    };
    const newest = itemAt(
      await this.runs.latest(place, { count: 1, kept: 'any' }),
      0,
    );

    for (const detector of USAGE_RUNS_DETECTORS) {
      await this.reported(() =>
        this.swept({
          line,
          station,
          place,
          newest,
          detector,
          known: known.flatMap((each) =>
            each.detector === detector ? [each.pattern] : [],
          ),
        }),
      );
    }
  }

  private async swept(input: {
    line: MaintainedLine;
    station: UsageStation;
    place: UsageRunsPlace;
    newest: UsageRun | undefined;
    detector: UsageRunsDetector;
    known: readonly Pattern[];
  }): Promise<void> {
    const { line, station, place, newest, detector, known } = input;
    const detection = USAGE_DETECTIONS[detector];
    const fixing = known.filter((each) => each.state === 'fixing');

    for (const pattern of fixing) {
      await this.reported(() =>
        this.settled({ pattern, station, place, detector }),
      );
    }

    const watched = new Map(
      known
        .filter((each) => each.state !== 'fixing')
        .map((each) => [each.key, each]),
    );
    const settling = new Set(fixing.map((each) => each.key));
    const now = this.clock.now();
    const baselineRuns = this.runs.baselineRuns;
    const runs = await this.runs.latest(place, {
      count: detection.read.latest(baselineRuns),
      kept: detection.read.kept,
    });

    for (const finding of detection.findings({
      station,
      runs,
      baselineRuns,
      now,
    })) {
      if (
        settling.has(finding.key) ||
        (newest !== undefined && detection.removed({ finding, newest }))
      ) {
        continue;
      }

      const pattern = watched.get(finding.key);
      watched.delete(finding.key);

      await this.reported(() =>
        pattern
          ? this.savedWhenChanged(
              pattern,
              pattern.measured(finding, now, line.enabled),
            )
          : this.patterns.add(
              Pattern.ofFinding({
                ...this.placeOf(line),
                finding,
                now,
                surfaces: line.enabled,
              }),
            ),
      );
    }

    for (const pattern of watched.values()) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          this.unfound({
            pattern,
            detection,
            newest,
            now,
            surfaces: line.enabled,
          }),
        ),
      );
    }
  }

  private unfound(input: {
    pattern: Pattern;
    detection: UsageDetection;
    newest: UsageRun | undefined;
    now: Date;
    surfaces: boolean;
  }): Pattern {
    const { pattern, newest, now } = input;
    const { evidence } = pattern;

    return evidence.source === 'usage' &&
      newest !== undefined &&
      input.detection.removed({ finding: evidence.finding, newest })
      ? pattern.removedFromStation(now)
      : pattern.measured(null, now, input.surfaces);
  }

  private async settled(input: {
    pattern: Pattern;
    station: UsageStation;
    place: UsageRunsPlace;
    detector: UsageRunsDetector;
  }): Promise<void> {
    const { pattern, station, place, detector } = input;
    const detection = USAGE_DETECTIONS[detector];
    const { evidence, fixingSince } = pattern;

    if (evidence.source !== 'usage' || !fixingSince) {
      return;
    }

    const now = this.clock.now();
    const scope = settleScopeOf({
      window: USAGE_DETECTOR_RULES[detector].settle,
      finding: evidence.finding,
      fixingSince,
      now,
    });
    const settling = scope
      ? await this.settlingAfter({
          detection,
          place,
          station,
          finding: evidence.finding,
          fixingSince,
          scope,
        })
      : detection.settling({
          station,
          afterFix: [],
          finding: evidence.finding,
          scope,
        });

    await this.savedWhenChanged(pattern, pattern.settledBy(settling, now));
  }

  private async settlingAfter(input: {
    detection: UsageDetection;
    place: UsageRunsPlace;
    station: UsageStation;
    finding: UsageFinding;
    fixingSince: Date;
    scope: SettleScope;
  }): Promise<UsageSettling> {
    const read = input.detection.read;
    let count = read.settle.runs;

    for (;;) {
      const afterFix = await this.runs.firstAfter(input.place, {
        count,
        kept: read.kept,
        after: input.fixingSince,
        otherThan: input.scope.otherThan,
      });
      const settling = input.detection.settling({
        station: input.station,
        afterFix,
        finding: input.finding,
        scope: input.scope,
      });

      if (
        settling.kind !== 'waiting' ||
        afterFix.length < count ||
        count >= read.settle.cap
      ) {
        return settling;
      }

      count = read.settle.cap;
    }
  }

  private placeOf(line: MaintainedLine) {
    return {
      id: PatternId.of(this.ids.generate()),
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      lineId: line.id,
    };
  }

  private async savedWhenChanged(
    pattern: Pattern,
    next: Pattern,
  ): Promise<void> {
    if (next !== pattern) {
      await this.patterns.save(next);
    }
  }
}
