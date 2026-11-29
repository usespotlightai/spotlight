import type {
  CheckCorrectionDto,
  CorrectionDto,
  PatternDetailDto,
  PatternDto,
  RateChangeDto,
} from '@maintenance/application/dto/maintenance.dto';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import {
  type CorrectionPattern,
  RESOLVED_AFTER_MS,
} from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionPatternRepository } from '@maintenance/domain/repositories/correction-pattern.repository';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { correctionRateChange } from '@maintenance/domain/services/correction-rate';
import {
  type FilingBlock,
  filingBlockOf,
} from '@maintenance/domain/services/filing-block';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

const sum = (values: readonly number[]): number =>
  values.reduce((total, each) => total + each, 0);

export class PatternViews {
  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly patterns: CorrectionPatternRepository,
    private readonly lines: LinesPort,
    private readonly runs: RunCountsPort,
    private readonly clock: ClockPort,
  ) {}

  async summaries(
    patterns: readonly CorrectionPattern[],
  ): Promise<PatternDto[]> {
    const now = this.clock.now();
    const viewed = await Promise.all(
      patterns.map(async (each) =>
        this.summaryOf(each, await this.fixOf(each, now), now),
      ),
    );

    return viewed.sort(
      (a, b) =>
        b.rank - a.rank || b.lastCorrectedAt.localeCompare(a.lastCorrectedAt),
    );
  }

  async detail(pattern: CorrectionPattern): Promise<PatternDetailDto> {
    const now = this.clock.now();
    const corrections = await this.corrections.find(
      pattern.members.map((each) => each.correctionId),
    );
    const checked = new Map(
      (pattern.historyCheck?.results ?? []).map(
        (each) => [each.correctionId.value, each.outcome] as const,
      ),
    );

    return {
      pattern: this.summaryOf(pattern, await this.fixOf(pattern, now), now),
      filingBlock: await this.filingBlockOf(pattern, now),
      corrections: corrections.map((each): CorrectionDto => ({
        id: each.id.value,
        taskId: each.taskId.value,
        source: each.source,
        text: each.text,
        repository:
          each.place?.repository.value ?? each.pair?.repository.value ?? null,
        path: each.place?.path ?? null,
        lineStart: each.place?.lines?.start ?? null,
        lineEnd: each.place?.lines?.end ?? null,
        before: each.pair?.before ?? null,
        after: each.pair?.after ?? null,
        at: each.at.toISOString(),
        checked: checked.get(each.id.value) ?? null,
      })),
    };
  }

  async lineRate(stations: readonly StationId[]): Promise<RateChangeDto> {
    const now = this.clock.now();
    const mid = new Date(now.getTime() - RESOLVED_AFTER_MS);
    const start = new Date(mid.getTime() - RESOLVED_AFTER_MS);
    const windows = [
      { from: start, to: mid },
      { from: mid, to: now },
    ];
    const counted = await Promise.all(
      stations.map(async (station) => ({
        runs: await this.runs.atStation(station, windows),
        corrections: await Promise.all(
          windows.map((window) =>
            this.corrections.countAtStation(
              station.value,
              window.from,
              window.to,
            ),
          ),
        ),
      })),
    );

    return correctionRateChange(
      {
        corrections: sum(counted.map((each) => each.corrections[0])),
        runs: sum(counted.map((each) => each.runs[0])),
      },
      {
        corrections: sum(counted.map((each) => each.corrections[1])),
        runs: sum(counted.map((each) => each.runs[1])),
      },
    );
  }

  private async filingBlockOf(
    pattern: CorrectionPattern,
    now: Date,
  ): Promise<FilingBlock | null> {
    const line = await this.lines.line(pattern.lineId);

    return filingBlockOf(
      pattern,
      {
        hasStation: (line?.station ?? null) !== null,
        maxOpen: line?.maxOpen ?? 0,
      },
      await this.patterns.ofLine(pattern.lineId),
      now,
    );
  }

  private async fixOf(
    pattern: CorrectionPattern,
    now: Date,
  ): Promise<RateChangeDto | null> {
    const since = pattern.fixingSince;

    if (!since) {
      return null;
    }

    const windows = [
      { from: new Date(since.getTime() - RESOLVED_AFTER_MS), to: since },
      { from: since, to: now },
    ];
    const stations = [
      ...new Set(pattern.members.map((each) => each.stationId.value)),
    ].map((each) => StationId.of(each));
    const runs = await Promise.all(
      stations.map((station) => this.runs.atStation(station, windows)),
    );
    const inWindow = (from: Date, to: Date) =>
      pattern.members.filter(
        (each) =>
          each.at.getTime() >= from.getTime() &&
          each.at.getTime() < to.getTime(),
      ).length;

    return correctionRateChange(
      {
        corrections: inWindow(windows[0].from, windows[0].to),
        runs: sum(runs.map((each) => each[0])),
      },
      {
        corrections: inWindow(windows[1].from, windows[1].to),
        runs: sum(runs.map((each) => each[1])),
      },
    );
  }

  private summaryOf(
    pattern: CorrectionPattern,
    fix: RateChangeDto | null,
    now: Date,
  ): PatternDto {
    const tally = pattern.tally;
    const recent = pattern.recentTally(now);
    const route = pattern.route;
    const check = pattern.historyCheck;

    return {
      id: pattern.id.value,
      lineId: pattern.lineId.value,
      key: pattern.key,
      summary: pattern.summary,
      type: pattern.type,
      state: pattern.state,
      rank: pattern.rank(now),
      corrections: tally.corrections,
      tasks: tally.tasks,
      recentCorrections: recent.corrections,
      recentTasks: recent.tasks,
      lastCorrectedAt: pattern.lastCorrectedAt.toISOString(),
      surfacedAt: iso(pattern.surfacedAt),
      fixingSince: iso(pattern.fixingSince),
      dismissedUntil: iso(pattern.dismissal?.until ?? null),
      route: route
        ? {
            kind: route.kind,
            taskId: route.kind === 'task' ? route.taskId.value : null,
            memoryId: route.kind === 'memory' ? route.memoryId : null,
          }
        : null,
      historyCheck: check
        ? { command: check.command, at: check.at.toISOString(), ...check.tally }
        : null,
      fix,
    };
  }
}

export const checkCorrectionOf = (each: Correction): CheckCorrectionDto => ({
  id: each.id.value,
  source: each.source,
  text: each.text,
  repository:
    each.place?.repository.value ?? each.pair?.repository.value ?? null,
  path: each.place?.path ?? null,
  lines: each.place?.lines ?? null,
  before: each.pair?.before ?? null,
  after: each.pair?.after ?? null,
});
