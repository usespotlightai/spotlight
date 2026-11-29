import type {
  CheckCorrectionDto,
  CheckCorrectionsDto,
  CorrectionDto,
  HistoryCheckDto,
  LineMaintenanceDto,
  PatternDetailDto,
  PatternDto,
  PatternRouteDto,
  RateChangeDto,
} from '@maintenance/application/dto/maintenance.dto';
import { PATTERN_STATES } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { ESTIMATED_SESSION_USD } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { RATE_VERDICTS } from '@maintenance/domain/services/correction-rate';
import {
  FILING_BLOCKS,
  type FilingBlock,
} from '@maintenance/domain/services/filing-block';
import { CORRECTION_SOURCES } from '@maintenance/domain/value-objects/correction-source';
import {
  CHECK_OUTCOMES,
  type CheckTally,
} from '@maintenance/domain/value-objects/history-check';
import { PATTERN_TYPES } from '@maintenance/domain/value-objects/pattern-type';
import { ApiProperty } from '@nestjs/swagger';

export class CorrectionRateChangeResponseDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    example: 0.4,
    description: 'Corrections per run before',
  })
  readonly before: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 0.1,
    description: 'Corrections per run after',
  })
  readonly after: number | null;

  @ApiProperty({
    enum: RATE_VERDICTS,
    enumName: 'CorrectionRateVerdict',
    description: 'insufficient while either side has fewer than 5 runs',
  })
  readonly verdict: RateChangeDto['verdict'];

  constructor(change: RateChangeDto) {
    this.before = change.before;
    this.after = change.after;
    this.verdict = change.verdict;
  }
}

export class PatternRouteResponseDto {
  @ApiProperty({
    enum: ['task', 'search', 'memory'],
    enumName: 'PatternRouteKind',
  })
  readonly kind: PatternRouteDto['kind'];

  @ApiProperty({ type: String, nullable: true, example: 'task_1' })
  readonly taskId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'memory_1' })
  readonly memoryId: string | null;

  constructor(route: PatternRouteDto) {
    this.kind = route.kind;
    this.taskId = route.taskId;
    this.memoryId = route.memoryId;
  }
}

export class HistoryCheckResponseDto {
  @ApiProperty({ example: 'npm run lint' })
  readonly command: string;

  @ApiProperty({ example: '2026-11-20T10:00:00.000Z' })
  readonly at: string;

  @ApiProperty({ example: 3 })
  readonly caught: number;

  @ApiProperty({ example: 1 })
  readonly missed: number;

  @ApiProperty({ example: 0 })
  readonly tooWide: number;

  @ApiProperty({ example: 1 })
  readonly notCheckable: number;

  constructor(check: HistoryCheckDto) {
    this.command = check.command;
    this.at = check.at;
    this.caught = check.caught;
    this.missed = check.missed;
    this.tooWide = check.tooWide;
    this.notCheckable = check.notCheckable;
  }
}

export class CorrectionPatternResponseDto {
  @ApiProperty({ example: 'pattern_1' })
  readonly id: string;

  @ApiProperty({ example: 'line_1' })
  readonly lineId: string;

  @ApiProperty({ example: 'missing-null-check' })
  readonly key: string;

  @ApiProperty({ example: 'Agents forget the null check on optional settings' })
  readonly summary: string;

  @ApiProperty({ enum: PATTERN_TYPES, enumName: 'CorrectionPatternType' })
  readonly type: PatternDto['type'];

  @ApiProperty({ enum: PATTERN_STATES, enumName: 'CorrectionPatternState' })
  readonly state: PatternDto['state'];

  @ApiProperty({
    example: 6,
    description: 'Corrections times tasks within the last 14 days',
  })
  readonly rank: number;

  @ApiProperty({ example: 4 })
  readonly corrections: number;

  @ApiProperty({ example: 3 })
  readonly tasks: number;

  @ApiProperty({ example: 3, description: 'Within the last 14 days' })
  readonly recentCorrections: number;

  @ApiProperty({ example: 2, description: 'Within the last 14 days' })
  readonly recentTasks: number;

  @ApiProperty({ example: '2026-11-20T10:00:00.000Z' })
  readonly lastCorrectedAt: string;

  @ApiProperty({ type: String, nullable: true })
  readonly surfacedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly fixingSince: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly dismissedUntil: string | null;

  @ApiProperty({ type: PatternRouteResponseDto, nullable: true })
  readonly route: PatternRouteResponseDto | null;

  @ApiProperty({ type: HistoryCheckResponseDto, nullable: true })
  readonly historyCheck: HistoryCheckResponseDto | null;

  @ApiProperty({
    type: CorrectionRateChangeResponseDto,
    nullable: true,
    description:
      'How often people corrected this in the 30 days before the fix against since, per run at its stations',
  })
  readonly fix: CorrectionRateChangeResponseDto | null;

  constructor(pattern: PatternDto) {
    this.id = pattern.id;
    this.lineId = pattern.lineId;
    this.key = pattern.key;
    this.summary = pattern.summary;
    this.type = pattern.type;
    this.state = pattern.state;
    this.rank = pattern.rank;
    this.corrections = pattern.corrections;
    this.tasks = pattern.tasks;
    this.recentCorrections = pattern.recentCorrections;
    this.recentTasks = pattern.recentTasks;
    this.lastCorrectedAt = pattern.lastCorrectedAt;
    this.surfacedAt = pattern.surfacedAt;
    this.fixingSince = pattern.fixingSince;
    this.dismissedUntil = pattern.dismissedUntil;
    this.route = pattern.route
      ? new PatternRouteResponseDto(pattern.route)
      : null;
    this.historyCheck = pattern.historyCheck
      ? new HistoryCheckResponseDto(pattern.historyCheck)
      : null;
    this.fix = pattern.fix
      ? new CorrectionRateChangeResponseDto(pattern.fix)
      : null;
  }
}

export class CorrectionResponseDto {
  @ApiProperty({ example: 'corr_1' })
  readonly id: string;

  @ApiProperty({ example: 'task_1' })
  readonly taskId: string;

  @ApiProperty({ enum: CORRECTION_SOURCES, enumName: 'CorrectionSource' })
  readonly source: CorrectionDto['source'];

  @ApiProperty({ type: String, nullable: true })
  readonly text: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'acme/api' })
  readonly repository: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'src/settings.ts' })
  readonly path: string | null;

  @ApiProperty({ type: Number, nullable: true })
  readonly lineStart: number | null;

  @ApiProperty({ type: Number, nullable: true })
  readonly lineEnd: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The agent commit a person pushed over',
  })
  readonly before: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The commit the person pushed',
  })
  readonly after: string | null;

  @ApiProperty({ example: '2026-11-20T10:00:00.000Z' })
  readonly at: string;

  @ApiProperty({
    enum: CHECK_OUTCOMES,
    enumName: 'CorrectionCheckOutcome',
    nullable: true,
    description: 'What the history check found for it',
  })
  readonly checked: CorrectionDto['checked'];

  constructor(correction: CorrectionDto) {
    this.id = correction.id;
    this.taskId = correction.taskId;
    this.source = correction.source;
    this.text = correction.text;
    this.repository = correction.repository;
    this.path = correction.path;
    this.lineStart = correction.lineStart;
    this.lineEnd = correction.lineEnd;
    this.before = correction.before;
    this.after = correction.after;
    this.at = correction.at;
    this.checked = correction.checked;
  }
}

export class CorrectionPatternDetailResponseDto {
  @ApiProperty({ type: CorrectionPatternResponseDto })
  readonly pattern: CorrectionPatternResponseDto;

  @ApiProperty({
    enum: [...FILING_BLOCKS, null],
    nullable: true,
    type: String,
    example: 'slots-full',
    description:
      'What stops filing the pattern now: not-waiting when it does not wait for the team, search-asked while a station search for it is being asked for, no-station when the line has no work station to file a task at, slots-full when every maintenance slot of the line holds an open task. Null when it can be filed',
  })
  readonly filingBlock: FilingBlock | null;

  @ApiProperty({ type: CorrectionResponseDto, isArray: true })
  readonly corrections: CorrectionResponseDto[];

  constructor(detail: PatternDetailDto) {
    this.pattern = new CorrectionPatternResponseDto(detail.pattern);
    this.filingBlock = detail.filingBlock;
    this.corrections = detail.corrections.map(
      (each) => new CorrectionResponseDto(each),
    );
  }
}

export class TaskMaintenanceResponseDto {
  @ApiProperty({
    type: CorrectionPatternDetailResponseDto,
    nullable: true,
    description: 'The pattern the task was filed to fix, when it was',
  })
  readonly fixes: CorrectionPatternDetailResponseDto | null;

  constructor(detail: PatternDetailDto | null) {
    this.fixes = detail ? new CorrectionPatternDetailResponseDto(detail) : null;
  }
}

export class GroupingSpendResponseDto {
  @ApiProperty({ example: '2026-11' })
  readonly month: string;

  @ApiProperty({ example: 1.25 })
  readonly spentUsd: number;

  @ApiProperty({ example: 5 })
  readonly capUsd: number;

  @ApiProperty({
    example: 0,
    description: `Sessions that ran with no price in USD, each charged ${ESTIMATED_SESSION_USD} USD against the cap`,
  })
  readonly unpriced: number;

  @ApiProperty({
    example: 0,
    description: `Sessions whose cost was never reported, because they failed to finish, waited too long or their task was deleted, each charged ${ESTIMATED_SESSION_USD} USD against the cap`,
  })
  readonly estimated: number;

  constructor(spend: LineMaintenanceDto['spend']) {
    this.month = spend.month;
    this.spentUsd = spend.spentUsd;
    this.capUsd = spend.capUsd;
    this.unpriced = spend.unpriced;
    this.estimated = spend.estimated;
  }
}

export class MaintenanceMeasuresResponseDto {
  @ApiProperty({
    example: 4,
    description:
      'Patterns filed as a maintenance task, a station search or a memory',
  })
  readonly filed: number;

  @ApiProperty({ example: 1, description: 'Patterns a person dismissed' })
  readonly dismissed: number;

  @ApiProperty({
    example: 2,
    description: 'Maintenance tasks whose pull request merged',
  })
  readonly merged: number;

  @ApiProperty({
    example: 1,
    description: 'Maintenance tasks closed or completed without a merge',
  })
  readonly closed: number;

  @ApiProperty({
    example: 5,
    description: 'Corrections a history check caught',
  })
  readonly caught: number;

  @ApiProperty({
    example: 6,
    description: 'Corrections a history check could check',
  })
  readonly checked: number;

  constructor(measures: LineMaintenanceDto['measures']) {
    this.filed = measures.filed;
    this.dismissed = measures.dismissed;
    this.merged = measures.merged;
    this.closed = measures.closed;
    this.caught = measures.caught;
    this.checked = measures.checked;
  }
}

export class LineMaintenanceResponseDto {
  @ApiProperty({ example: 'line_1' })
  readonly lineId: string;

  @ApiProperty({ description: 'Whether patterns surface on this line' })
  readonly enabled: boolean;

  @ApiProperty({
    description: 'Whether codebase patterns are filed as tasks without asking',
  })
  readonly automatic: boolean;

  @ApiProperty({ example: 2 })
  readonly maxOpen: number;

  @ApiProperty({ example: 1, description: 'Maintenance tasks open now' })
  readonly open: number;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Build',
    description: 'The station maintenance tasks are filed at',
  })
  readonly station: string | null;

  @ApiProperty({
    description:
      'Whether maintenance is off because the line has several work stations and names none for maintenance tasks',
  })
  readonly needsStation: boolean;

  @ApiProperty({ type: GroupingSpendResponseDto })
  readonly spend: GroupingSpendResponseDto;

  @ApiProperty({
    type: CorrectionRateChangeResponseDto,
    description:
      'Corrections per run on the line in the last 30 days against the 30 before',
  })
  readonly correctionRate: CorrectionRateChangeResponseDto;

  @ApiProperty({ type: MaintenanceMeasuresResponseDto })
  readonly measures: MaintenanceMeasuresResponseDto;

  @ApiProperty({ type: CorrectionPatternResponseDto, isArray: true })
  readonly patterns: CorrectionPatternResponseDto[];

  constructor(line: LineMaintenanceDto) {
    this.lineId = line.lineId;
    this.enabled = line.enabled;
    this.automatic = line.automatic;
    this.maxOpen = line.maxOpen;
    this.open = line.open;
    this.station = line.station;
    this.needsStation = line.needsStation;
    this.spend = new GroupingSpendResponseDto(line.spend);
    this.measures = new MaintenanceMeasuresResponseDto(line.measures);
    this.correctionRate = new CorrectionRateChangeResponseDto(
      line.correctionRate,
    );
    this.patterns = line.patterns.map(
      (each) => new CorrectionPatternResponseDto(each),
    );
  }
}

export class CheckLinesResponseDto {
  @ApiProperty({ example: 12 })
  readonly start: number;

  @ApiProperty({ example: 14 })
  readonly end: number;

  constructor(lines: { start: number; end: number }) {
    this.start = lines.start;
    this.end = lines.end;
  }
}

export class CheckCorrectionResponseDto {
  @ApiProperty({ example: 'corr_1' })
  readonly id: string;

  @ApiProperty({ enum: CORRECTION_SOURCES, enumName: 'CorrectionSource' })
  readonly source: CheckCorrectionDto['source'];

  @ApiProperty({ type: String, nullable: true })
  readonly text: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'acme/api' })
  readonly repository: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly path: string | null;

  @ApiProperty({ type: CheckLinesResponseDto, nullable: true })
  readonly lines: CheckLinesResponseDto | null;

  @ApiProperty({ type: String, nullable: true })
  readonly before: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly after: string | null;

  constructor(correction: CheckCorrectionDto) {
    this.id = correction.id;
    this.source = correction.source;
    this.text = correction.text;
    this.repository = correction.repository;
    this.path = correction.path;
    this.lines = correction.lines
      ? new CheckLinesResponseDto(correction.lines)
      : null;
    this.before = correction.before;
    this.after = correction.after;
  }
}

export class CheckCorrectionsResponseDto {
  @ApiProperty({ example: 'pattern_1' })
  readonly patternId: string;

  @ApiProperty({ example: 'Agents forget the null check on optional settings' })
  readonly summary: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { 'acme/api': 'npm ci' },
    description: 'The setup command of each repository, by owner/name',
  })
  readonly setups: Record<string, string>;

  @ApiProperty({ type: CheckCorrectionResponseDto, isArray: true })
  readonly corrections: CheckCorrectionResponseDto[];

  constructor(check: CheckCorrectionsDto) {
    this.patternId = check.patternId;
    this.summary = check.summary;
    this.setups = { ...check.setups };
    this.corrections = check.corrections.map(
      (each) => new CheckCorrectionResponseDto(each),
    );
  }
}

export class CheckTallyResponseDto {
  @ApiProperty({ example: 3 })
  readonly caught: number;

  @ApiProperty({ example: 1 })
  readonly missed: number;

  @ApiProperty({ example: 0 })
  readonly tooWide: number;

  @ApiProperty({ example: 1 })
  readonly notCheckable: number;

  constructor(tally: CheckTally) {
    this.caught = tally.caught;
    this.missed = tally.missed;
    this.tooWide = tally.tooWide;
    this.notCheckable = tally.notCheckable;
  }
}
