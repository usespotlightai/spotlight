import { UsageReadCutError } from '@maintenance/application/errors/usage-read-cut.error';
import { UsageReadUnreadError } from '@maintenance/application/errors/usage-read-unread.error';
import type {
  HandOffsPlace,
  HandOffsPort,
} from '@maintenance/application/ports/hand-offs.port';
import type { HandedOverChecksPort } from '@maintenance/application/ports/handed-over-checks.port';
import type {
  LinesPort,
  MaintainedLine,
  MaintainedStation,
} from '@maintenance/application/ports/lines.port';
import type { StationAsksPort } from '@maintenance/application/ports/station-asks.port';
import type { UsageDigestsPort } from '@maintenance/application/ports/usage-digests.port';
import type {
  MemoryOwner,
  UsageMemoriesPort,
} from '@maintenance/application/ports/usage-memories.port';
import type {
  UsageRunsPlace,
  UsageRunsPort,
} from '@maintenance/application/ports/usage-runs.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import {
  Pattern,
  type MemoryHold,
  type UsageSettling,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import type { UsageDetectionScope } from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { promptCauseOf } from '@maintenance/domain/services/prompt-cause';
import {
  CHECKS_READ,
  checksAfterHandOverFindings,
  checksAfterHandOverSettling,
  checksReadSince,
  checksTasksToName,
} from '@maintenance/domain/services/usage-detectors/checks-after-hand-over';
import {
  DIGEST_READ,
  type DigestDetection,
} from '@maintenance/domain/services/usage-detectors/digest-detection';
import { FAILING_TOOL_CALL_DETECTION } from '@maintenance/domain/services/usage-detectors/failing-tool-call';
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
  INEFFECTIVE_MEMORY_BEFORE_RUNS,
  INEFFECTIVE_MEMORY_WINDOW_RUNS,
  ineffectiveMemoryFinding,
  ineffectiveMemorySettling,
  memoriesBriefingRuns,
  memoryHoldOf,
  type RunsBefore,
  runsBeforeOf,
} from '@maintenance/domain/services/usage-detectors/ineffective-memory';
import {
  ASKS_READ,
  answersToRead,
  asksReadSince,
  needlessAskFindings,
  needlessAskSettling,
} from '@maintenance/domain/services/usage-detectors/needless-ask';
import {
  earlyReadsReadOf,
  earlyReadsReadSince,
  rediscoveryFindings,
  rediscoverySettling,
} from '@maintenance/domain/services/usage-detectors/rediscovery';
import { RETRY_LOOP_DETECTION } from '@maintenance/domain/services/usage-detectors/retry-loop';
import {
  setupTimesReadOf,
  setupTimesReadSince,
  slowSetupFindings,
  slowSetupSettling,
} from '@maintenance/domain/services/usage-detectors/slow-setup';
import {
  type SettleScope,
  settleScopeOf,
  settledOnLiveConfig,
  type UsageDetection,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import { USAGE_DETECTIONS } from '@maintenance/domain/services/usage-detectors/usage-detections';
import {
  wastedLookupsReadOf,
  wastedLookupsReadSince,
  wastedOrderFindings,
  wastedOrderSettling,
} from '@maintenance/domain/services/usage-detectors/wasted-order';
import { CorrectedRuns } from '@maintenance/domain/value-objects/corrected-runs.vo';
import type { UsageDigestRead } from '@maintenance/domain/value-objects/digest-read';
import type { EarlyReadsRead } from '@maintenance/domain/value-objects/early-reads-run';
import type { SendBackReason } from '@maintenance/domain/value-objects/hand-off-run';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { SetupTimesRead } from '@maintenance/domain/value-objects/setup-time';
import type {
  AnswerReading,
  AsksRead,
} from '@maintenance/domain/value-objects/station-ask';
import {
  isUsageRunsDetector,
  type UsageDetector,
  USAGE_RUNS_DETECTORS,
  type UsageRunsDetector,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  MemoryReview,
  UsageMemory,
  UsageRun,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import type { WastedLookupsRead } from '@maintenance/domain/value-objects/wasted-lookups-run';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

interface DetectedPattern {
  readonly pattern: Pattern;
  readonly detector: UsageRunsDetector;
}

const NO_HOLD: MemoryHold = { kind: 'none' };

const subjectOf = (pattern: Pattern): string | null =>
  pattern.evidence.source === 'usage' ? pattern.evidence.finding.subject : null;

interface FixingPattern {
  readonly pattern: Pattern;
  readonly finding: UsageFinding;
  readonly progress: UsageSettlingProgress;
  readonly fixingSince: Date;
}

const STATION_SWEPT_DETECTORS = [
  'checks-after-hand-over',
  'needless-ask',
  'failing-tool-call',
  'ineffective-memory',
  'retry-loop',
  'slow-setup',
  'rediscovery',
  'wasted-order',
] as const;

type StationSweptDetector = (typeof STATION_SWEPT_DETECTORS)[number];

const isStationSweptDetector = (
  detector: UsageDetector,
): detector is StationSweptDetector =>
  STATION_SWEPT_DETECTORS.some((each) => each === detector);

const causedIn = (
  station: MaintainedStation,
  findings: readonly UsageFinding[],
): UsageFinding[] =>
  findings.map((each) =>
    each.withConfigCause(promptCauseOf(each, station.prompt)),
  );

const settledIn = (
  station: MaintainedStation,
  settling: UsageSettling,
): UsageSettling =>
  settling.kind === 'over'
    ? {
        ...settling,
        finding: settling.finding.withConfigCause(
          promptCauseOf(settling.finding, station.prompt),
        ),
      }
    : settling;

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

// A step that lost a race to another writer re-reads the line's patterns and applies again this many times at most; past that the look at the line fails, and its schedule retries it.
const MAX_SWEEP_ATTEMPTS = 3;

interface KnownOnLine {
  readonly runs: ReadonlyMap<string, readonly DetectedPattern[]>;
  readonly handOffs: readonly Pattern[];
  readonly byStation: Record<
    StationSweptDetector,
    ReadonlyMap<string, readonly Pattern[]>
  >;
}

export class DetectUsagePatterns {
  readonly name = 'Usage pattern detection';

  constructor(
    private readonly patterns: PatternRepository,
    private readonly runs: UsageRunsPort,
    private readonly handOffs: HandOffsPort,
    private readonly checks: HandedOverChecksPort,
    private readonly asks: StationAsksPort,
    private readonly digests: UsageDigestsPort,
    private readonly memories: UsageMemoriesPort,
    private readonly corrections: CorrectionRepository,
    private readonly work: WorkPort,
    private readonly lines: LinesPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly reports: ErrorReportsPort,
  ) {}

  async sweep(): Promise<void> {
    for (const line of await this.lines.all()) {
      await this.detected(line, 'sweep');
    }
  }

  // A sweep runs every detector on the line; a look at its digests runs only the detectors that read run digests.
  detected(line: MaintainedLine, scope: UsageDetectionScope): Promise<void> {
    return this.reported(() => this.sweptLine(line, scope));
  }

  // A conflict is not reported here: it goes up to the step that re-reads the patterns and applies the step again.
  private async reported(work: () => Promise<void>): Promise<void> {
    await work().catch((error: unknown) => {
      if (error instanceof PatternVersionConflictError) {
        throw error;
      }
      this.reports.report(error, { source: this.name });
    });
  }

  private async sweptLine(
    line: MaintainedLine,
    scope: UsageDetectionScope,
  ): Promise<void> {
    let known = await this.knownOn(line);
    const step = async (
      work: (current: KnownOnLine) => Promise<void>,
    ): Promise<void> => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await this.reported(() => work(known));
          return;
        } catch (error) {
          if (
            !(error instanceof PatternVersionConflictError) ||
            attempt >= MAX_SWEEP_ATTEMPTS
          ) {
            throw error;
          }
          known = await this.knownOn(line);
        }
      }
    };

    for (const station of line.stations) {
      const id = station.id.value;

      if (scope === 'sweep') {
        await step((current) =>
          this.sweptStation(line, station, current.runs.get(id) ?? []),
        );
        await step((current) =>
          this.sweptChecks(
            line,
            station,
            current.byStation['checks-after-hand-over'].get(id) ?? [],
          ),
        );
        await step((current) =>
          this.sweptAsks(
            line,
            station,
            current.byStation['needless-ask'].get(id) ?? [],
          ),
        );
      }
      await step((current) =>
        this.sweptDigests(line, station, {
          failing: current.byStation['failing-tool-call'].get(id) ?? [],
          loops: current.byStation['retry-loop'].get(id) ?? [],
          setup: current.byStation['slow-setup'].get(id) ?? [],
          rediscovery: current.byStation.rediscovery.get(id) ?? [],
          wastedOrder: current.byStation['wasted-order'].get(id) ?? [],
        }),
      );
    }

    if (scope === 'sweep') {
      await step((current) => this.handOffsSwept(line, current.handOffs));
      await step((current) =>
        this.memoriesSwept(line, current.byStation['ineffective-memory']),
      );
    }
  }

  // The usage patterns of the line by what sweeps them; one whose station left the line is withdrawn.
  private async knownOn(line: MaintainedLine): Promise<KnownOnLine> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.read(line);
      } catch (error) {
        if (
          !(error instanceof PatternVersionConflictError) ||
          attempt >= MAX_SWEEP_ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }

  private async read(line: MaintainedLine): Promise<KnownOnLine> {
    const runs = new Map<string, readonly DetectedPattern[]>();
    const handOffs: Pattern[] = [];
    const byStation: Record<StationSweptDetector, Map<string, Pattern[]>> = {
      'checks-after-hand-over': new Map(),
      'needless-ask': new Map(),
      'failing-tool-call': new Map(),
      'ineffective-memory': new Map(),
      'retry-loop': new Map(),
      'slow-setup': new Map(),
      rediscovery: new Map(),
      'wasted-order': new Map(),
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

      if (isStationSweptDetector(detector)) {
        const known = byStation[detector];

        if (onLine) {
          known.set(evidence.stationId.value, [
            ...(known.get(evidence.stationId.value) ?? []),
            pattern,
          ]);
        } else {
          await this.reported(() =>
            this.patterns.save(pattern.withdrawn(this.clock.now())),
          );
        }
      } else if (!isUsageRunsDetector(detector)) {
        if (handOffPairOf(line, pattern)) {
          handOffs.push(pattern);
        } else {
          await this.reported(() =>
            this.patterns.save(pattern.withdrawn(this.clock.now())),
          );
        }
      } else if (onLine) {
        runs.set(evidence.stationId.value, [
          ...(runs.get(evidence.stationId.value) ?? []),
          { pattern, detector },
        ]);
      } else {
        await this.reported(() =>
          this.patterns.save(pattern.withdrawn(this.clock.now())),
        );
      }
    }

    return { runs, handOffs, byStation };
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
    holdOf?: (key: string) => MemoryHold;
  }): Promise<void> {
    const { line, known, now, holdOf } = input;
    const findings = new Map(
      input.findings.map((each) => [each.key, each] as const),
    );
    const surfaces = (key: string): boolean =>
      line.enabled && (holdOf?.(key).kind ?? 'none') === 'none';
    const held = (pattern: Pattern): Pattern =>
      holdOf ? pattern.heldBy(holdOf(pattern.key), now) : pattern;

    for (const pattern of known.filter(input.measures)) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          held(
            pattern.measured(
              findings.get(pattern.key) ?? null,
              now,
              surfaces(pattern.key),
            ),
          ),
        ),
      );
    }

    for (const finding of findings.values()) {
      if (!known.some((each) => each.key === finding.key)) {
        await this.reported(() =>
          this.patterns.add(
            held(
              Pattern.ofFinding({
                ...this.placeOf(line),
                finding,
                now,
                surfaces: surfaces(finding.key),
              }),
            ),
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

    if (ofTasks.cut) {
      return this.cut(line, to, HAND_OFF_READ.taskRunsCap);
    }

    const triggers = await this.work.triggersOf(
      ofTasks.runs.flatMap((each) => (each.passed ? [each.runId] : [])),
    );

    return { kind: 'read', to, runs: ofTasks.runs, triggers };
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

    const sentBack = (await this.corrections.ofTasks(taskIds)).flatMap((each) =>
      each.source === 'sent-back' &&
      each.text !== null &&
      bounced.some((bounce) => bounce.runId.equals(each.runId))
        ? [{ runId: each.runId, text: each.text }]
        : [],
    );
    const handedOver = await this.work.handoverNotes(
      bounced.flatMap((each) =>
        each.sentBackBy === 'run' ? [each.runId] : [],
      ),
    );

    return [
      ...sentBack,
      ...handedOver.map((each) => ({ runId: each.runId, text: each.text })),
    ];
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
    station: MaintainedStation,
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
            settledIn(
              station,
              checksAfterHandOverSettling({
                station,
                read,
                names,
                finding,
                progress,
                fixingSince,
                now,
              }),
            ),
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
      findings: causedIn(station, detected.findings),
      now,
    });
  }

  private async sweptAsks(
    line: MaintainedLine,
    station: MaintainedStation,
    known: readonly Pattern[],
  ): Promise<void> {
    const place = {
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      stationId: station.id,
    };
    const now = this.clock.now();
    const fixing = fixingOf(known);
    const read = await this.asks.askedBetween(place, {
      after: asksReadSince(
        now,
        fixing.map((each) => each.fixingSince),
      ),
      until: now,
      ...ASKS_READ,
    });

    if (read.kind === 'cut') {
      this.reportedCut({
        line,
        detector: 'needless-ask',
        stationId: station.id,
        cap: read.cap,
      });
    }
    const answers = await this.answersOf(read);

    for (const { pattern, progress, fixingSince } of fixing) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          pattern.settledBy(
            needlessAskSettling({
              station,
              read,
              answers,
              progress,
              fixingSince,
              now,
            }),
            now,
          ),
        ),
      );
    }

    const detected = needlessAskFindings({ station, read, answers, now });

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

  // How maintenance's classification read each person's answer to an ask; one not classified yet is left out until it is.
  private async answersOf(read: AsksRead): Promise<AnswerReading[]> {
    const wanted = answersToRead(read);
    const taskIds = [
      ...new Map(
        wanted.map((each) => [each.taskId.value, each.taskId]),
      ).values(),
    ];

    if (taskIds.length === 0) {
      return [];
    }

    const keys = new Set(
      wanted.map((each) => `${each.taskId.value}:${each.position}`),
    );

    return (await this.corrections.ofTasks(taskIds)).flatMap((each) =>
      each.source === 'message' &&
      each.classified &&
      keys.has(`${each.taskId.value}:${each.notePosition}`)
        ? [
            {
              taskId: each.taskId,
              position: each.notePosition ?? -1,
              corrects: each.faultsItsRun,
              text: each.text,
            },
          ]
        : [],
    );
  }

  private async sweptDigests(
    line: MaintainedLine,
    station: MaintainedStation,
    known: {
      readonly failing: readonly Pattern[];
      readonly loops: readonly Pattern[];
      readonly setup: readonly Pattern[];
      readonly rediscovery: readonly Pattern[];
      readonly wastedOrder: readonly Pattern[];
    },
  ): Promise<void> {
    const now = this.clock.now();
    const sinceOf = <Item>(
      detection: DigestDetection<Item>,
      patterns: readonly Pattern[],
    ): Date =>
      detection.readSince(
        now,
        fixingOf(patterns).map((each) => each.fixingSince),
      );
    const failingSince = sinceOf(FAILING_TOOL_CALL_DETECTION, known.failing);
    const loopsSince = sinceOf(RETRY_LOOP_DETECTION, known.loops);
    const setupSince = setupTimesReadSince(
      now,
      fixingOf(known.setup).map((each) => each.fixingSince),
    );
    const earlyReadsSince = earlyReadsReadSince(
      now,
      fixingOf(known.rediscovery).map((each) => each.fixingSince),
    );
    const wastedLookupsSince = wastedLookupsReadSince(
      now,
      fixingOf(known.wastedOrder).map((each) => each.fixingSince),
    );
    const read = await this.digests.between(
      {
        workspaceId: line.workspaceId,
        teamId: line.teamId,
        stationId: station.id,
      },
      {
        after: new Date(
          Math.min(
            failingSince.getTime(),
            loopsSince.getTime(),
            setupSince.getTime(),
            earlyReadsSince.getTime(),
            wastedLookupsSince.getTime(),
          ),
        ),
        until: now,
        ...DIGEST_READ,
      },
    );

    await this.reported(() =>
      this.sweptDigested({
        line,
        station,
        known: known.failing,
        detection: FAILING_TOOL_CALL_DETECTION,
        read: FAILING_TOOL_CALL_DETECTION.readOf(read, failingSince),
        now,
      }),
    );
    await this.reported(() =>
      this.sweptDigested({
        line,
        station,
        known: known.loops,
        detection: RETRY_LOOP_DETECTION,
        read: RETRY_LOOP_DETECTION.readOf(read, loopsSince),
        now,
      }),
    );
    await this.reported(() =>
      this.sweptSetupTimes({
        line,
        station,
        known: known.setup,
        read: setupTimesReadOf(read, setupSince),
        now,
      }),
    );
    await this.reported(() =>
      this.sweptEarlyReads({
        line,
        station,
        known: known.rediscovery,
        read: earlyReadsReadOf(read, earlyReadsSince),
        now,
      }),
    );
    await this.reported(() =>
      this.sweptWastedLookups({
        line,
        station,
        known: known.wastedOrder,
        read: wastedLookupsReadOf(read, wastedLookupsSince),
        now,
      }),
    );
  }

  private async sweptWastedLookups(input: {
    line: MaintainedLine;
    station: UsageStation;
    known: readonly Pattern[];
    read: WastedLookupsRead;
    now: Date;
  }): Promise<void> {
    const { line, station, known, read, now } = input;

    if (read.kind === 'cut') {
      this.reportedCut({
        line,
        detector: 'wasted-order',
        stationId: station.id,
        cap: read.cap,
      });
    }

    for (const { pattern, finding, progress, fixingSince } of fixingOf(known)) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          pattern.settledBy(
            wastedOrderSettling({
              station,
              finding,
              read,
              progress,
              fixingSince,
              now,
            }),
            now,
          ),
        ),
      );
    }

    const detected = wastedOrderFindings({ station, read, now });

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

  private async sweptEarlyReads(input: {
    line: MaintainedLine;
    station: UsageStation;
    known: readonly Pattern[];
    read: EarlyReadsRead;
    now: Date;
  }): Promise<void> {
    const { line, station, known, read, now } = input;
    const fixing = fixingOf(known);

    if (read.kind === 'cut') {
      this.reportedCut({
        line,
        detector: 'rediscovery',
        stationId: station.id,
        cap: read.cap,
      });
    }

    const inPlace = await this.memoriesInPlace(
      line,
      fixing.map((each) => each.pattern),
    );

    for (const { pattern, progress, fixingSince } of fixing) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          pattern.settledBy(
            rediscoverySettling({
              station,
              targets:
                pattern.evidence.source === 'usage'
                  ? pattern.evidence.finding.targets
                  : [],
              read,
              progress,
              fixingSince,
              inPlaceSince: inPlace.get(pattern.key) ?? null,
              now,
            }),
            now,
          ),
        ),
      );
    }

    const detected = rediscoveryFindings({ station, read, now });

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

  private async memoriesInPlace(
    owner: MemoryOwner,
    patterns: readonly Pattern[],
  ): Promise<ReadonlyMap<string, Date>> {
    const remembered = patterns.flatMap((pattern) =>
      pattern.route?.kind === 'memory'
        ? [{ key: pattern.key, proposalId: pattern.route.proposalId }]
        : [],
    );

    if (remembered.length === 0) {
      return new Map();
    }

    const standingSince = await this.memories.standingSinceOf(
      owner,
      remembered.map((each) => each.proposalId),
    );

    return new Map(
      remembered.flatMap(({ key, proposalId }) => {
        const since = standingSince.get(proposalId);

        return since ? [[key, since] as const] : [];
      }),
    );
  }

  private async sweptDigested<Item>(input: {
    line: MaintainedLine;
    station: MaintainedStation;
    known: readonly Pattern[];
    detection: DigestDetection<Item>;
    read: UsageDigestRead<Item>;
    now: Date;
  }): Promise<void> {
    const { line, station, known, detection, read, now } = input;
    const fixing = fixingOf(known);

    if (read.kind === 'cut') {
      this.reportedCut({
        line,
        detector: detection.detector,
        stationId: station.id,
        cap: read.cap,
      });
    }

    const names = await this.work.taskNames(
      detection
        .tasksToName({
          read,
          now,
          settling: fixing.map((each) => ({
            subject: each.finding.subject,
            fixingSince: each.fixingSince,
          })),
        })
        .map((each) => TaskId.of(each)),
    );

    for (const { pattern, finding, progress, fixingSince } of fixing) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          pattern.settledBy(
            settledIn(
              station,
              detection.settling({
                station,
                read,
                names,
                finding,
                progress,
                fixingSince,
                now,
              }),
            ),
            now,
          ),
        ),
      );
    }

    const detected = detection.findings({ station, read, names, now });

    if (detected.kind === 'unread') {
      this.reports.report(
        new UsageReadUnreadError({
          detector: detection.detector,
          lineId: line.id.value,
          stationId: station.id.value,
          counts: detected.counts,
          mostUnread:
            USAGE_DETECTOR_RULES[detection.detector].evidence.mostUnread,
        }),
        {
          source: this.name,
          workspaceId: line.workspaceId.value,
          teamId: line.teamId.value,
        },
      );
    }

    if (detected.kind === 'measured') {
      await this.measuredAndAdded({
        line,
        known,
        measures: (pattern) => pattern.state !== 'fixing',
        findings: causedIn(station, detected.findings),
        now,
      });
    }
  }

  private async sweptSetupTimes(input: {
    line: MaintainedLine;
    station: UsageStation;
    known: readonly Pattern[];
    read: SetupTimesRead;
    now: Date;
  }): Promise<void> {
    const { line, station, known, read, now } = input;
    const fixing = fixingOf(known);

    if (read.kind === 'cut') {
      this.reportedCut({
        line,
        detector: 'slow-setup',
        stationId: station.id,
        cap: read.cap,
      });
    }

    for (const { pattern, finding, progress, fixingSince } of fixing) {
      await this.reported(() =>
        this.savedWhenChanged(
          pattern,
          pattern.settledBy(
            slowSetupSettling({
              station,
              read,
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

    const detected = slowSetupFindings({ station, read, now });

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

  private async memoriesSwept(
    line: MaintainedLine,
    known: ReadonlyMap<string, readonly Pattern[]>,
  ): Promise<void> {
    const reads: {
      readonly station: UsageStation;
      readonly runs: readonly UsageRun[];
      readonly known: readonly Pattern[];
    }[] = [];

    for (const station of line.stations) {
      const runs = await this.runs.latest(
        {
          workspaceId: line.workspaceId,
          teamId: line.teamId,
          stationId: station.id,
        },
        {
          count: INEFFECTIVE_MEMORY_WINDOW_RUNS,
          kept: 'any',
          undecided: 'left-out',
        },
      );
      reads.push({ station, runs, known: known.get(station.id.value) ?? [] });
    }

    const subjects = reads.flatMap((each) => [
      ...memoriesBriefingRuns(each.runs),
      ...each.known.flatMap((pattern) => subjectOf(pattern) ?? []),
    ]);
    const memoryIds = [...new Set(subjects)];
    const memories = new Map(
      (memoryIds.length === 0
        ? []
        : await this.memories.ofTeam(line, memoryIds)
      ).map((each) => [each.id, each] as const),
    );
    const now = this.clock.now();
    const standing = [...memories.values()].filter((each) => each.standing);
    const reviews: ReadonlyMap<string, MemoryReview> =
      standing.length === 0
        ? new Map()
        : await this.memories.latestReviewsOf(
            line,
            standing.map((each) => each.id),
          );
    const holds = new Map(
      standing.map(
        (each) =>
          [each.id, memoryHoldOf(reviews.get(each.id) ?? null, now)] as const,
      ),
    );

    for (const { station, runs, known: atStation } of reads) {
      for (const pattern of atStation.filter(
        (each) => each.state === 'fixing',
      )) {
        await this.reported(() => this.memorySettled(line, pattern, memories));
      }

      const findings = await this.memoryFindings(line, station, runs, [
        ...memories.values(),
      ]);
      const subjectsByKey = new Map([
        ...atStation.map((each) => [each.key, subjectOf(each)] as const),
        ...findings.map((each) => [each.key, each.subject] as const),
      ]);

      await this.measuredAndAdded({
        line,
        known: atStation,
        measures: (pattern) => pattern.state !== 'fixing',
        findings,
        now,
        holdOf: (key) => {
          const subject = subjectsByKey.get(key) ?? null;

          return (subject === null ? undefined : holds.get(subject)) ?? NO_HOLD;
        },
      });
    }
  }

  private async memoryFindings(
    line: MaintainedLine,
    station: UsageStation,
    runs: readonly UsageRun[],
    memories: readonly UsageMemory[],
  ): Promise<UsageFinding[]> {
    if (!memories.some((each) => each.standing)) {
      return [];
    }

    // Memories approved at the same time on the same setups want the same
    // earlier runs: read each such set once, and the corrections of all of
    // them in one query, rather than two queries per memory.
    const wants = new Map<string, RunsBefore>();
    const wantOf = new Map<UsageMemory, string>();

    for (const memory of memories) {
      const wanted = runsBeforeOf(memory, runs);

      if (wanted && wanted.setups.length > 0) {
        const key = [
          wanted.from.toISOString(),
          wanted.before.toISOString(),
          ...[...wanted.setups].sort(),
        ].join('|');

        wants.set(key, wanted);
        wantOf.set(memory, key);
      }
    }

    const earlier = new Map<string, readonly UsageRun[]>();

    for (const [key, wanted] of wants) {
      earlier.set(
        key,
        await this.runs.lastBefore(
          {
            workspaceId: line.workspaceId,
            teamId: line.teamId,
            stationId: station.id,
          },
          { count: INEFFECTIVE_MEMORY_BEFORE_RUNS, kept: 'any', ...wanted },
        ),
      );
    }

    const corrected = await this.correctedRunsOf([
      ...runs,
      ...[...earlier.values()].flat(),
    ]);
    const findings: UsageFinding[] = [];

    for (const memory of memories) {
      const key = wantOf.get(memory);
      const finding = ineffectiveMemoryFinding({
        station,
        memory,
        runs,
        before: key === undefined ? [] : (earlier.get(key) ?? []),
        corrected,
      });

      if (finding) {
        findings.push(finding);
      }
    }

    return findings;
  }

  private async correctedRunsOf(
    runs: readonly UsageRun[],
  ): Promise<CorrectedRuns> {
    const taskIds = [
      ...new Map(runs.map((each) => [each.taskId.value, each.taskId])).values(),
    ];

    return taskIds.length === 0
      ? CorrectedRuns.NONE
      : CorrectedRuns.of(await this.corrections.ofTasks(taskIds));
  }

  private async memorySettled(
    owner: MemoryOwner,
    pattern: Pattern,
    memories: ReadonlyMap<string, UsageMemory>,
  ): Promise<void> {
    const { route } = pattern;

    if (route?.kind !== 'memory-change') {
      return;
    }

    const memory = memories.get(route.revisionId) ?? null;
    const settling = ineffectiveMemorySettling({
      memory,
      review: memory?.standing
        ? await this.memories.reviewIn(owner, {
            revisionId: route.revisionId,
            retirementId: route.retirementId,
          })
        : null,
    });

    await this.savedWhenChanged(
      pattern,
      pattern.settledBy(settling, this.clock.now()),
    );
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
      await this.runs.latest(place, {
        count: 1,
        kept: 'any',
        undecided: 'left-out',
      }),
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
        this.settled({ pattern, station, place, newest, detector }),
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
      undecided: detection.read.undecided ?? 'left-out',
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
    newest: UsageRun | undefined;
    detector: UsageRunsDetector;
  }): Promise<void> {
    const { pattern, station, place, newest, detector } = input;
    const detection = USAGE_DETECTIONS[detector];
    const { evidence, fixingSince } = pattern;

    if (evidence.source !== 'usage' || !fixingSince) {
      return;
    }

    const now = this.clock.now();
    const since = pattern.fixRunsSince;
    const basedOn = pattern.fixBasedOn;
    const basedOnRunConfig = pattern.fixBasedOnRunConfig;
    const configChange = pattern.fixedByConfigChange
      ? {
          since,
          basedOn,
          basedOnRunConfig,
          tookEffectAt: await this.configTookEffectAt({
            place,
            finding: evidence.finding,
            fixingSince,
            fix: since === null ? null : { since, basedOn, basedOnRunConfig },
          }),
        }
      : null;
    const scope = settleScopeOf({
      window: USAGE_DETECTOR_RULES[detector].settle,
      finding: evidence.finding,
      fixingSince,
      now,
      configChange,
    });
    const measured = scope
      ? await this.settlingAfter({
          detection,
          place,
          station,
          finding: evidence.finding,
          scope,
        })
      : detection.settling({
          station,
          afterFix: [],
          finding: evidence.finding,
          scope,
        });
    const settling = settledOnLiveConfig({
      detection,
      settling: measured,
      newest,
    });

    await this.savedWhenChanged(
      pattern,
      pattern.settledBy(settling, now, configChange?.tookEffectAt ?? null),
    );
  }

  // When the first run that counts for the change began: since the station took it, on any config but the one it replaced; without that, the first on another config than the found one since the merge.
  private async configTookEffectAt(input: {
    place: UsageRunsPlace;
    finding: UsageFinding;
    fixingSince: Date;
    fix: {
      since: Date;
      basedOn: string | null;
      basedOnRunConfig: string | null;
    } | null;
  }): Promise<Date | null> {
    const found = input.finding.agentFingerprint;

    if (input.fix === null && found === null) {
      return null;
    }

    const first = itemAt(
      await this.runs.firstAfter(
        input.place,
        input.fix === null
          ? {
              count: 1,
              kept: 'any',
              undecided: 'left-out',
              after: input.fixingSince,
              otherThan: found,
              notOn: null,
            }
          : {
              count: 1,
              kept: 'any',
              undecided: 'left-out',
              after: input.fix.since,
              otherThan: input.fix.basedOnRunConfig,
              notOn: input.fix.basedOn,
            },
      ),
      0,
    );

    return first?.beganAt ?? null;
  }

  private async settlingAfter(input: {
    detection: UsageDetection;
    place: UsageRunsPlace;
    station: UsageStation;
    finding: UsageFinding;
    scope: SettleScope;
  }): Promise<UsageSettling> {
    const read = input.detection.read;
    let count = read.settle.runs;

    for (;;) {
      const afterFix = await this.runs.firstAfter(input.place, {
        count,
        kept: read.kept,
        undecided: read.undecided ?? 'left-out',
        after: input.scope.after,
        otherThan: input.scope.otherThan,
        notOn: input.scope.notOn,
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
