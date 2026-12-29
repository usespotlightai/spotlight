import type {
  TaskCorrectionDto,
  LinkedPatternDto,
  PatternLinkDto,
  PatternMergeDto,
  LessonDto,
  LessonEvidenceDto,
  AddressedCorrectionsDto,
  CheckCorrectionDto,
  CheckCorrectionsDto,
  CorrectionDto,
  CorrectionThresholdDto,
  FixProofDto,
  GroupingSpendDto,
  HistoryCheckDto,
  LineMaintenanceDto,
  PatternDetailDto,
  SearchHandOverDto,
  PatternDto,
  PatternFromCorrectionsDetailDto,
  PatternFromCorrectionsDto,
  PatternFromUsageDetailDto,
  PatternFixLandedAgainDto,
  PatternFixRevertDto,
  PatternHandBackDto,
  PatternChangeRunsDto,
  PatternChangeVerdictDto,
  PatternVerdictWaitDto,
  PatternOutsideChangeDto,
  PatternFromUsageDto,
  PatternMatchDto,
  PatternRouteDto,
  PatternConfigFixDto,
  ConfigFixPartDto,
  PatternSearchEndDto,
  PatternSearchEndedDto,
  PatternSearchPullRequestDto,
  PatternTaskDraftDto,
  RateChangeDto,
  FindingProseDto,
  ProsePartDto,
  UsageFindingDto,
  UsageSettlingByRunsDto,
  UsageSettlingByTimeDto,
} from '@maintenance/application/dto/maintenance.dto';
import type { StationIcon } from '@maintenance/application/ports/station-icons.port';
import {
  ESTIMATED_SESSION_USD,
  GROUPING_CAP_PER_LINE_USD,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { PATTERN_STATES } from '@maintenance/domain/lifecycles/pattern.lifecycle';
import { CHANGE_OUTCOMES } from '@maintenance/domain/services/config-change-verdict';
import {
  FILING_BLOCKS,
  type FilingBlock,
} from '@maintenance/domain/services/filing-block';
import {
  STATION_DELIVERIES,
  type StationDelivers,
} from '@maintenance/domain/services/filing-station';
import { FIX_PROOF_KINDS } from '@maintenance/domain/services/fix-proof';
import {
  MEMORY_CHANGE_PULL_REQUEST_STATES,
  type MemoryChangePullRequest,
  type MemoryChangePullRequestState,
} from '@maintenance/domain/services/memory-change-pull-request';
import { CORRECTION_SOURCES } from '@maintenance/domain/value-objects/correction-source';
import { CORRECTION_UNCHECKABLE_REASONS } from '@maintenance/domain/value-objects/correction-uncheckable';
import {
  CHECK_OUTCOMES,
  type CheckTally,
} from '@maintenance/domain/value-objects/history-check';
import {
  LESSON_COMPONENTS,
  LESSON_CONFIDENCES,
  LESSON_KINDS,
  LESSON_SCOPES,
  LESSON_SOURCES,
  LESSON_VERDICTS,
} from '@maintenance/domain/value-objects/lesson-evidence';
import { PATTERN_FILING_KINDS } from '@maintenance/domain/value-objects/pattern-route';
import { PATTERN_TYPES } from '@maintenance/domain/value-objects/pattern-type';
import { CONFIG_FIX_PART_KINDS } from '@maintenance/domain/value-objects/run-config';
import { USAGE_DETECTORS } from '@maintenance/domain/value-objects/usage-detector';
import { RUNS_WAITING_FOR } from '@maintenance/domain/value-objects/usage-settling';
import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';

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

  constructor(change: RateChangeDto) {
    this.before = change.before;
    this.after = change.after;
  }
}

class SearchHandOverChangeResponseDto {
  @ApiProperty({
    example: 'tool',
    description:
      'What part of the station config it changes: prompt, harness, model, effort, profile, image, repository, skill, tool, decisions, memories or judge',
  })
  readonly part: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'checks',
    description: 'Which one of the part it changes',
  })
  readonly name: string | null;

  @ApiProperty({ enum: ['added', 'removed', 'changed'] })
  readonly kind: 'added' | 'removed' | 'changed';

  @ApiProperty({ type: String, nullable: true })
  readonly was: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly now: string | null;

  constructor(change: SearchHandOverDto['changes'][number]) {
    this.part = change.part;
    this.name = change.name;
    this.kind = change.kind;
    this.was = change.was;
    this.now = change.now;
  }
}

class SearchHandOverResponseDto {
  @ApiProperty({ example: 'f2b6a1c0-5d4e-4b3a-9c8d-7e6f5a4b3c2d' })
  readonly searchId: string;

  @ApiProperty({ example: 'no-checks-tool' })
  readonly candidate: string;

  @ApiProperty({
    example: 'Its best candidate, no-checks-tool, passed every other check.',
  })
  readonly evidence: string;

  @ApiProperty({ type: [SearchHandOverChangeResponseDto] })
  readonly changes: readonly SearchHandOverChangeResponseDto[];

  constructor(handOver: SearchHandOverDto) {
    this.searchId = handOver.searchId;
    this.candidate = handOver.candidate;
    this.evidence = handOver.evidence;
    this.changes = handOver.changes.map(
      (each) => new SearchHandOverChangeResponseDto(each),
    );
  }
}

class PatternSearchEndResponseDto {
  @ApiProperty({ example: '2026-11-30T01:24:54.668Z' })
  readonly at: string;

  @ApiProperty({
    example:
      'Spotlight did not replay the candidate: the search reached its ceiling first.',
  })
  readonly reason: string;

  @ApiProperty({
    enum: ['team', 'canary', 'retry', 'apply', 'applied'],
    description:
      'Team: it waits for the team to change the config by hand or dismiss it. Canary: a replay cannot prove a fix, so it waits for a canary on live tasks. Retry: the search stopped without a verdict on the pattern, so Spotlight searches again after a day. Apply: its change merged, but Spotlight did not see the station take it in time, so a person has to apply it. Applied: the station took that change since.',
  })
  readonly waitsFor: 'team' | 'canary' | 'retry' | 'apply' | 'applied';

  @ApiProperty({
    type: SearchHandOverResponseDto,
    nullable: true,
    description:
      'The best candidate the search left to a person, as it may hide the failure, which the team may open as a config pull request',
  })
  readonly handOver: SearchHandOverResponseDto | null;

  constructor(end: PatternSearchEndedDto) {
    this.at = end.at;
    this.reason = end.reason;
    this.waitsFor = end.waitsFor;
    this.handOver = end.handOver && new SearchHandOverResponseDto(end.handOver);
  }
}

class PatternSearchRefusalResponseDto {
  @ApiProperty({ example: '2026-12-03T09:12:40.120Z' })
  readonly at: string;

  @ApiProperty({
    example: 'Search is off for the station in the Terraform of the line.',
  })
  readonly reason: string;

  constructor(refusal: PatternSearchEndDto) {
    this.at = refusal.at;
    this.reason = refusal.reason;
  }
}

class ConfigFixPartResponseDto {
  @ApiProperty({
    enum: CONFIG_FIX_PART_KINDS,
    enumName: 'ConfigFixPartKind',
    description:
      'skill: the files of one skill. prompt: the station’s prompt. settings: what the Terraform itself sets, including which skills the station enables',
  })
  readonly kind: ConfigFixPartDto['kind'];

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'tidepool-conventions',
    description: 'The key of the skill, for a skill',
  })
  readonly key: string | null;

  constructor(part: ConfigFixPartDto) {
    this.kind = part.kind;
    this.key = part.key;
  }
}

class PatternConfigFixResponseDto {
  @ApiProperty({
    example: '2026-12-02T03:26:17.052Z',
    description: 'When the fix merged',
  })
  readonly mergedAt: string;

  @ApiProperty({
    type: [String],
    nullable: true,
    example: ['skills/core/tidepool-conventions/SKILL.md'],
    description:
      'The files of the station config the fix changed, by their path in the folder of the line’s Terraform. Null for a fix merged before Spotlight kept them',
  })
  readonly files: readonly string[] | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-05T03:30:00.000Z',
    description:
      'When Spotlight found that the runs of the station still used the config from before the fix. Null while Spotlight still checks',
  })
  readonly unappliedAt: string | null;

  @ApiProperty({
    type: [ConfigFixPartResponseDto],
    nullable: true,
    description:
      'The parts of the config the fix changed that the runs still used from before it. Null while Spotlight still checks, or for a fix without its files',
  })
  readonly unappliedParts: readonly ConfigFixPartResponseDto[] | null;

  constructor(fix: PatternConfigFixDto) {
    this.mergedAt = fix.mergedAt;
    this.files = fix.files;
    this.unappliedAt = fix.unappliedAt;
    this.unappliedParts =
      fix.unappliedParts?.map((each) => new ConfigFixPartResponseDto(each)) ??
      null;
  }
}

class PatternVerdictWaitResponseDto {
  @ApiProperty({
    example: 'https://github.com/acme/api/pull/252',
    description: 'The merged config pull request of the pattern’s search',
  })
  readonly pullRequest: string;

  @ApiProperty({ example: '2026-12-03T17:53:00.000Z' })
  readonly mergedAt: string;

  @ApiProperty({
    example: '2026-12-31T17:53:00.000Z',
    description:
      'When the before/after verdict is due at the latest; it can come sooner when the runs after the merge decide',
  })
  readonly verdictBy: string;

  @ApiProperty({
    example:
      'Watching live runs to confirm the fix. Narrow patterns can take up to 28 days, because the check counts every run at the station; its canary already tried it on live tasks before the merge.',
    description: 'What the pattern waits for, in one line',
  })
  readonly says: string;

  constructor(wait: PatternVerdictWaitDto) {
    this.pullRequest = wait.pullRequest;
    this.mergedAt = wait.mergedAt;
    this.verdictBy = wait.verdictBy;
    this.says = wait.says;
  }
}

class PatternOutsideChangeResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'https://github.com/acme/config/pull/970',
    description:
      'The merged config pull request that made the change, when Spotlight knows it',
  })
  readonly pullRequest: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 970 })
  readonly number: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '8a64e4bb-91fd-41fc-be6f-4d4363552c2e',
    description: 'The search whose pull request made the change, when one did',
  })
  readonly searchId: string | null;

  @ApiProperty({
    example: '2027-01-14T09:24:28.179Z',
    description: 'When Spotlight saw the station take the change',
  })
  readonly liveSince: string;

  @ApiProperty({
    example: 'Watching runs since search 8a64e4bb’s change in #970.',
    description: 'Who changed the config, in one line',
  })
  readonly says: string;

  constructor(change: PatternOutsideChangeDto) {
    this.pullRequest = change.pullRequest;
    this.number = change.number;
    this.searchId = change.searchId;
    this.liveSince = change.liveSince;
    this.says = change.says;
  }
}

class PatternChangeRunsResponseDto {
  @ApiProperty({
    example: 3,
    description:
      'Recurrences of the pattern, or the station’s corrected runs for a harm watch',
  })
  readonly count: number;

  @ApiProperty({ example: 364, description: 'Runs at the station' })
  readonly runs: number;

  constructor(seen: PatternChangeRunsDto) {
    this.count = seen.count;
    this.runs = seen.runs;
  }
}

class PatternChangeVerdictResponseDto {
  @ApiProperty({
    example: 'https://github.com/acme/api/pull/252',
    description: 'The merged config pull request of the pattern’s search',
  })
  readonly pullRequest: string;

  @ApiProperty({ example: '2026-12-03T17:53:00.000Z' })
  readonly mergedAt: string;

  @ApiProperty({
    example: '2026-12-31T17:53:00.000Z',
    description: 'When the verdict or harm watch ended',
  })
  readonly endedAt: string;

  @ApiProperty({
    enum: CHANGE_OUTCOMES,
    enumName: 'PatternChangeOutcome',
    description:
      'What it found. A harm watch, for a pattern Spotlight cannot count on each run, ends as harm, no-harm or not-exercised; not-exercised means no run came after the change',
  })
  readonly outcome: PatternChangeVerdictDto['outcome'];

  @ApiProperty({ enum: ['low', 'medium'] })
  readonly confidence: PatternChangeVerdictDto['confidence'];

  @ApiProperty({
    enum: ['pattern', 'station-corrections', 'station-outcome'],
    description:
      'What the verdict reads: the pattern’s recurrences, Insights’ outcome of the change at the station for a harm watch, or the station’s corrected runs for an older harm watch',
  })
  readonly counts: PatternChangeVerdictDto['counts'];

  @ApiProperty({
    type: PatternChangeRunsResponseDto,
    nullable: true,
    description: 'The window before the merge; null when unmeasured',
  })
  readonly before: PatternChangeRunsResponseDto | null;

  @ApiProperty({
    type: PatternChangeRunsResponseDto,
    nullable: true,
    description:
      'The window after the merge, or the runs an early verdict tested; null when unmeasured',
  })
  readonly after: PatternChangeRunsResponseDto | null;

  @ApiProperty({
    example: 28,
    description: 'Whole days after the merge the verdict read',
  })
  readonly afterDays: number;

  @ApiProperty({
    example:
      'Not exercised: no run at the station in the 28 days after the change, so the harm watch checked nothing.',
    description: 'What it found, in one line',
  })
  readonly says: string;

  constructor(verdict: PatternChangeVerdictDto) {
    this.pullRequest = verdict.pullRequest;
    this.mergedAt = verdict.mergedAt;
    this.endedAt = verdict.endedAt;
    this.outcome = verdict.outcome;
    this.confidence = verdict.confidence;
    this.counts = verdict.counts;
    this.before = verdict.before
      ? new PatternChangeRunsResponseDto(verdict.before)
      : null;
    this.after = verdict.after
      ? new PatternChangeRunsResponseDto(verdict.after)
      : null;
    this.afterDays = verdict.afterDays;
    this.says = verdict.says;
  }
}

class PatternHandBackResponseDto {
  @ApiProperty({ example: '2026-12-03T15:20:00.000Z' })
  readonly at: string;

  @ApiProperty({ example: 'task_1', description: 'The task handed back' })
  readonly taskId: string;

  @ApiProperty({
    example: 'The cause is the prompt of Code Review, not the code.',
    description: 'Why, as the agent’s hand-over note says',
  })
  readonly reason: string;

  constructor(handBack: PatternHandBackDto) {
    this.at = handBack.at;
    this.taskId = handBack.taskId;
    this.reason = handBack.reason;
  }
}

class PatternSearchPullRequestResponseDto {
  @ApiProperty({ example: 'https://github.com/acme/config/pull/573' })
  readonly pullRequest: string;

  @ApiProperty({ type: Number, nullable: true, example: 573 })
  readonly number: number | null;

  constructor(dto: PatternSearchPullRequestDto) {
    this.pullRequest = dto.pullRequest;
    this.number = dto.number;
  }
}

class PatternFixRevertResponseDto {
  @ApiProperty({ example: '2026-12-02T03:34:50.000Z' })
  readonly at: string;

  @ApiProperty({
    example: 'https://github.com/acme/api/pull/162',
    description: 'The pull request that reverted the fix',
  })
  readonly pullRequest: string;

  @ApiProperty({ type: Number, nullable: true, example: 162 })
  readonly number: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why, as the description of the revert says, when it says more than what it reverts',
  })
  readonly reason: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'https://github.com/acme/api/pull/155',
    description:
      'The merged pull request of the fix that was reverted, when Spotlight knows it',
  })
  readonly fix: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 155 })
  readonly fixNumber: number | null;

  constructor(revert: PatternFixRevertDto) {
    this.at = revert.at;
    this.pullRequest = revert.pullRequest;
    this.number = revert.number;
    this.reason = revert.reason;
    this.fix = revert.fix;
    this.fixNumber = revert.fixNumber;
  }
}

class PatternFixLandedAgainResponseDto {
  @ApiProperty({
    example: 'https://github.com/acme/api/pull/170',
    description: 'The pull request of the same task that landed a fix again',
  })
  readonly pullRequest: string;

  @ApiProperty({ type: Number, nullable: true, example: 170 })
  readonly number: number | null;

  @ApiProperty({
    example: 'https://github.com/acme/api/pull/162',
    description: 'The pull request that reverted the fix before it',
  })
  readonly revertedBy: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why, as the description of the revert says, when it says more than what it reverts',
  })
  readonly reason: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'https://github.com/acme/api/pull/155',
    description:
      'The merged pull request of the fix that was reverted, when Spotlight knows it',
  })
  readonly reverted: string | null;

  constructor(landed: PatternFixLandedAgainDto) {
    this.pullRequest = landed.pullRequest;
    this.number = landed.number;
    this.revertedBy = landed.revertedBy;
    this.reason = landed.reason;
    this.reverted = landed.reverted;
  }
}

class FixProofResponseDto {
  @ApiProperty({ example: 'https://github.com/acme/api/pull/7' })
  readonly pullRequest: string;

  @ApiProperty({
    example: '3f9c2a1b7d4e5f60718293a4b5c6d7e8f9012345',
    description: 'The head commit the verdict is about',
  })
  readonly head: string;

  @ApiProperty({
    enum: FIX_PROOF_KINDS,
    enumName: 'FixProofKind',
    description:
      'proved: a History check on the head caught a correction and missed none. missed, too-wide: it ran on the head and does not tell the mistake apart. not-checked: no History check ran on the head. nothing-checkable: it could check no correction. after-config-apply, after-settling: a usage pattern, shown by its detector after the merge',
  })
  readonly kind: FixProofDto['kind'];

  @ApiProperty({
    enum: ['success', 'failure', 'neutral'],
    enumName: 'FixProofConclusion',
    description: 'How the check on GitHub shows it',
  })
  readonly conclusion: FixProofDto['conclusion'];

  @ApiProperty({
    example: 'No History check ran on this commit',
  })
  readonly title: string;

  @ApiProperty()
  readonly summary: string;

  @ApiProperty({ example: '2026-12-02T10:23:16.000Z' })
  readonly at: string;

  constructor(proof: FixProofDto) {
    this.pullRequest = proof.pullRequest;
    this.head = proof.head;
    this.kind = proof.kind;
    this.conclusion = proof.conclusion;
    this.title = proof.title;
    this.summary = proof.summary;
    this.at = proof.at;
  }
}

class MemoryChangePullRequestResponseDto {
  @ApiProperty({ example: 'https://github.com/acme/handbook/pull/7' })
  readonly url: string;

  @ApiProperty({
    enum: MEMORY_CHANGE_PULL_REQUEST_STATES,
    enumName: 'MemoryChangePullRequestState',
    description:
      'open while the team reviews it, merged once the change applies, closed once the team turns it down',
  })
  readonly state: MemoryChangePullRequestState;

  constructor(pullRequest: MemoryChangePullRequest) {
    this.url = pullRequest.url;
    this.state = pullRequest.state;
  }
}

class PatternRouteResponseDto {
  @ApiProperty({
    enum: PATTERN_FILING_KINDS,
    enumName: 'PatternFilingKind',
    description:
      'task while a task fixes it, search while a station search does, memory while a proposed memory does, team while the team changes how it works, memory-change while the team reviews a change to the memory it is about',
  })
  readonly kind: PatternRouteDto['kind'];

  @ApiProperty({ type: String, nullable: true, example: 'task_1' })
  readonly taskId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'proposal_1',
    description: 'The memory proposal a memory route waits in',
  })
  readonly proposalId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'revision_1',
    description: 'The revision of the memory file a memory change retires',
  })
  readonly revisionId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'retirement_1',
    description:
      'The retirement whose pull request deletes the memory file, while the team reviews it',
  })
  readonly retirementId: string | null;

  @ApiProperty({
    type: MemoryChangePullRequestResponseDto,
    nullable: true,
    description:
      'The pull request of a memory change; null before it opens one, and for every other route',
  })
  readonly pullRequest: MemoryChangePullRequestResponseDto | null;

  constructor(route: PatternRouteDto) {
    this.kind = route.kind;
    this.taskId = route.taskId;
    this.proposalId = route.proposalId;
    this.revisionId = route.revisionId;
    this.retirementId = route.retirementId;
    this.pullRequest = route.pullRequest
      ? new MemoryChangePullRequestResponseDto(route.pullRequest)
      : null;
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

export class UsageFactResponseDto {
  @ApiProperty({ example: 'Cost per successful run' })
  readonly label: string;

  @ApiProperty({ example: '$0.84 over the last 10 runs' })
  readonly value: string;

  constructor(fact: UsageFindingDto['facts'][number]) {
    this.label = fact.label;
    this.value = fact.value;
  }
}

export class UsageExampleResponseDto {
  @ApiProperty({ example: 'run_1' })
  readonly runId: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Fix login redirect',
    description:
      'The title of the task the run worked on, or none when the task is gone',
  })
  readonly taskTitle: string | null;

  @ApiProperty({ example: '2026-11-20T10:00:00.000Z' })
  readonly beganAt: string;

  @ApiProperty({ example: '$2.10, accepted' })
  readonly note: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'FAIL test/db.test.ts > migrates an old db\nTestTimeoutError: Test timed out in 5000ms.',
    description:
      'What the run printed that shows the pattern, as plain text lines, such as why a check failed. None when the pattern quotes no output',
  })
  readonly output: string | null;

  @ApiProperty({
    type: String,
    isArray: true,
    example: ['test/db.test.ts > migrates an old db'],
    description:
      'The tests that failed in the run, as the test runner names them. Empty when the pattern is not about a failed check, or the output names no test',
  })
  readonly failedTests: string[];

  constructor(example: UsageFindingDto['examples'][number]) {
    this.runId = example.runId;
    this.taskTitle = example.taskTitle;
    this.beganAt = example.beganAt;
    this.note = example.note;
    this.output = example.output;
    this.failedTests = [...example.failedTests];
  }
}

const PROSE_PART_KINDS = ['text', 'value', 'station'] as const;

export class ProseStationIconResponseDto {
  @ApiProperty({
    example: 2,
    description: 'Where the station sits on its line',
  })
  readonly position: number;

  @ApiProperty({ example: 4, description: 'How many stations the line has' })
  readonly count: number;

  @ApiProperty({ example: 'blue' })
  readonly color: string;

  constructor(icon: StationIcon) {
    this.position = icon.position;
    this.count = icon.count;
    this.color = icon.color;
  }
}

export class ProsePartResponseDto {
  @ApiProperty({
    enum: PROSE_PART_KINDS,
    enumName: 'ProsePartKind',
    description:
      'What the part is: text Spotlight writes the same for every finding, a value the runs measured, or a station',
  })
  readonly kind: (typeof PROSE_PART_KINDS)[number];

  @ApiProperty({
    example: '41s',
    description: 'The text to show, or the name of the station',
  })
  readonly text: string;

  @ApiProperty({
    type: ProseStationIconResponseDto,
    nullable: true,
    description:
      'The icon of the station. None for text and values, and when the station is gone',
  })
  readonly icon: ProseStationIconResponseDto | null;

  constructor(part: ProsePartDto) {
    this.kind = part.kind;
    this.text = part.text;
    this.icon =
      part.kind === 'station' && part.icon
        ? new ProseStationIconResponseDto(part.icon)
        : null;
  }
}

export class ProseShareResponseDto {
  @ApiProperty({ example: 'Setup' })
  readonly part: string;

  @ApiProperty({ example: 'Rest of the run' })
  readonly rest: string;

  @ApiProperty({
    example: 53,
    description: 'The whole percent of a run the part takes',
  })
  readonly percent: number;

  constructor(share: NonNullable<FindingProseDto['share']>) {
    this.part = share.part;
    this.rest = share.rest;
    this.percent = share.percent;
  }
}

export class FindingProseResponseDto {
  @ApiProperty({
    example: 'Review runs spend more than 50% of their time in setup',
  })
  readonly headline: string;

  @ApiProperty({
    type: 'array',
    description: 'What the runs show, as paragraphs of parts',
    items: {
      type: 'array',
      items: { $ref: getSchemaPath(ProsePartResponseDto) },
    },
  })
  readonly paragraphs: ProsePartResponseDto[][];

  @ApiProperty({
    type: ProseShareResponseDto,
    nullable: true,
    description:
      'The share of a run the finding is about, when it is about one',
  })
  readonly share: ProseShareResponseDto | null;

  @ApiProperty({
    type: ProsePartResponseDto,
    isArray: true,
    nullable: true,
    description: 'The change the finding proposes, or none',
  })
  readonly proposal: ProsePartResponseDto[] | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Slowest runs',
    description:
      'The label before the example runs, or none when it shows none',
  })
  readonly examplesLead: string | null;

  constructor(prose: FindingProseDto) {
    this.headline = prose.headline;
    this.paragraphs = prose.paragraphs.map((each) =>
      each.map((part) => new ProsePartResponseDto(part)),
    );
    this.share = prose.share && new ProseShareResponseDto(prose.share);
    this.proposal =
      prose.proposal &&
      prose.proposal.map((part) => new ProsePartResponseDto(part));
    this.examplesLead = prose.examplesLead;
  }
}

@ApiExtraModels(ProsePartResponseDto)
export class UsageFindingResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'Agree on what work from Implementation must have before Review takes it',
    description: 'The change it proposes to the team, when it goes to the team',
  })
  readonly proposal: string | null;

  @ApiProperty({
    type: FindingProseResponseDto,
    nullable: true,
    description: 'How the finding reads to a person, as text from its detector',
  })
  readonly prose: FindingProseResponseDto | null;

  @ApiProperty({
    type: UsageFactResponseDto,
    isArray: true,
    description:
      'What the runs show: the measure against its baseline, the token split, model and effort',
  })
  readonly facts: UsageFactResponseDto[];

  @ApiProperty({
    type: UsageExampleResponseDto,
    isArray: true,
    description: 'The runs that show it most',
  })
  readonly examples: UsageExampleResponseDto[];

  constructor(finding: UsageFindingDto) {
    this.proposal = finding.proposal;
    this.prose = finding.prose && new FindingProseResponseDto(finding.prose);
    this.facts = finding.facts.map((each) => new UsageFactResponseDto(each));
    this.examples = finding.examples.map(
      (each) => new UsageExampleResponseDto(each),
    );
  }
}

export class PatternMatchResponseDto {
  @ApiProperty({ example: 'pattern_1' })
  readonly id: string;

  @ApiProperty({ example: 'line_1' })
  readonly lineId: string;

  @ApiProperty({ example: 'Agents forget the null check on optional settings' })
  readonly summary: string;

  @ApiProperty({ enum: PATTERN_STATES, enumName: 'PatternState' })
  readonly state: PatternMatchDto['state'];

  constructor(match: PatternMatchDto) {
    this.id = match.id;
    this.lineId = match.lineId;
    this.summary = match.summary;
    this.state = match.state;
  }
}

class LinkedPatternResponseDto {
  @ApiProperty({ example: 'pattern_2' })
  readonly id: string;

  @ApiProperty({
    example: 'Glossary runs repeat bash up to 4 times in a row on 4 tasks',
  })
  readonly summary: string;

  @ApiProperty({ enum: PATTERN_STATES, enumName: 'PatternState' })
  readonly state: LinkedPatternDto['state'];

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Same failing command, bash, on the same tasks',
    description:
      'Why Spotlight linked it, from the evidence the two share; null for the lead, the pattern the others are filed under',
  })
  readonly reason: string | null;

  @ApiProperty({
    description: 'Whether it is the lead, which the others are filed under',
  })
  readonly lead: boolean;

  constructor(linked: LinkedPatternDto) {
    this.id = linked.id;
    this.summary = linked.summary;
    this.state = linked.state;
    this.reason = linked.reason;
    this.lead = linked.lead;
  }
}

class PatternLinkResponseDto {
  @ApiProperty({
    example: 'pattern_1',
    description: 'The lead it is filed under',
  })
  readonly patternId: string;

  @ApiProperty({ example: 'Same failing command, bash, on the same tasks' })
  readonly reason: string;

  @ApiProperty({ example: '2026-11-20T10:00:00.000Z' })
  readonly at: string;

  constructor(link: PatternLinkDto) {
    this.patternId = link.patternId;
    this.reason = link.reason;
    this.at = link.at;
  }
}

class PatternMergeResponseDto {
  @ApiProperty({
    example: 'New glossary entry left out the required In the API section',
    description: 'The summary of the pattern folded into this one',
  })
  readonly summary: string;

  @ApiProperty({ example: 'Sorted from the same correction' })
  readonly reason: string;

  @ApiProperty({ example: '2026-11-20T10:00:00.000Z' })
  readonly at: string;

  constructor(merge: PatternMergeDto) {
    this.summary = merge.summary;
    this.reason = merge.reason;
    this.at = merge.at;
  }
}

class PatternBaseResponseDto {
  @ApiProperty({ example: 'pattern_1' })
  readonly id: string;

  @ApiProperty({ example: 'line_1' })
  readonly lineId: string;

  @ApiProperty({ example: 'missing-null-check' })
  readonly key: string;

  @ApiProperty({ example: 'Agents forget the null check on optional settings' })
  readonly summary: string;

  @ApiProperty({ enum: PATTERN_TYPES, enumName: 'PatternType' })
  readonly type: PatternDto['type'];

  @ApiProperty({ enum: PATTERN_STATES, enumName: 'PatternState' })
  readonly state: PatternDto['state'];

  @ApiProperty({
    example: 1.5,
    description:
      'How far the pattern is past what surfaces it: 1 when it just surfaces. For corrections, recent corrections over 3 times recent tasks over 2; for usage, the measure over its threshold',
  })
  readonly rank: number;

  @ApiProperty({
    example: 4,
    description: 'Corrections, or runs that show a usage pattern',
  })
  readonly seen: number;

  @ApiProperty({ example: 3 })
  readonly tasks: number;

  @ApiProperty({
    example: 3,
    description:
      'Corrections within the last 14 days, or the runs of a usage finding',
  })
  readonly recentSeen: number;

  @ApiProperty({ example: 2, description: 'Tasks of recentSeen' })
  readonly recentTasks: number;

  @ApiProperty({
    example: '2026-11-20T10:00:00.000Z',
    description: 'The last correction, or the last run of a usage finding',
  })
  readonly lastSeenAt: string;

  @ApiProperty({ type: String, nullable: true })
  readonly surfacedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly fixingSince: string | null;

  @ApiProperty({
    type: PatternSearchEndResponseDto,
    nullable: true,
    description:
      'When and why the last station search of the pattern ended without a config change, while the pattern waits for the team',
  })
  readonly searchEnd: PatternSearchEndResponseDto | null;

  @ApiProperty({
    type: PatternSearchRefusalResponseDto,
    nullable: true,
    description:
      'When and why the station refused the search Spotlight asked for by itself, on a line that searches by itself, while the pattern waits for the team. Spotlight asks again later',
  })
  readonly searchRefusal: PatternSearchRefusalResponseDto | null;

  @ApiProperty({
    type: PatternSearchRefusalResponseDto,
    nullable: true,
    description:
      'Since when and why the config pull request of the pattern’s search waits for the station’s file in the repository, while the pattern waits for that change to merge. Spotlight keeps the pick and tries again',
  })
  readonly searchBlock: PatternSearchRefusalResponseDto | null;

  @ApiProperty({
    type: PatternSearchPullRequestResponseDto,
    nullable: true,
    description:
      'The config pull request the pattern’s search opened, while the pattern waits for the team to merge it',
  })
  readonly searchPullRequest: PatternSearchPullRequestResponseDto | null;

  @ApiProperty({
    type: PatternConfigFixResponseDto,
    nullable: true,
    description:
      'A merged fix that changed files of the line’s station config. While the pattern is fixing, Spotlight checks that the runs of the station take the new config. Once unapplied, the pattern waits for the team',
  })
  readonly configFix: PatternConfigFixResponseDto | null;

  @ApiProperty({
    type: PatternFixRevertResponseDto,
    nullable: true,
    description:
      'When and how a person reverted the merged fix of the task the pattern was filed to, while the pattern waits for the team',
  })
  readonly fixRevert: PatternFixRevertResponseDto | null;

  @ApiProperty({
    type: PatternHandBackResponseDto,
    nullable: true,
    description:
      'When and why the agent of the pattern’s maintenance task handed the task back with no change, since the cause is not in the code, while the pattern waits for the team. Spotlight does not file it to a task again by itself',
  })
  readonly handBack: PatternHandBackResponseDto | null;

  @ApiProperty({
    type: FixProofResponseDto,
    isArray: true,
    description:
      'Spotlight’s verdict on the head of each open pull request of the fix: whether it shows that the fix removes the pattern’s cause. Spotlight posts the same verdict on the head as the check “Spotlight: fix removes the cause”',
  })
  readonly fixProofs: readonly FixProofResponseDto[];

  @ApiProperty({ type: String, nullable: true })
  readonly dismissedUntil: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'An artefact of the test task mix',
    description: 'Why the person dismissed the pattern, when they said',
  })
  readonly dismissedReason: string | null;

  @ApiProperty({
    type: PatternVerdictWaitResponseDto,
    nullable: true,
    description:
      'While Spotlight’s before/after verdict on the merged config change of the pattern’s search is due: the verdict counts every run at the station, so a narrow pattern can take the whole window to confirm',
  })
  readonly verdictWait: PatternVerdictWaitResponseDto | null;

  @ApiProperty({
    type: PatternOutsideChangeResponseDto,
    nullable: true,
    description:
      'A change to the station’s run config from outside the pattern’s own searches, live after its evidence: the pattern’s search waits up to a week for the runs on it, and the change is credited only once they measure the pattern lower',
  })
  readonly outsideChange: PatternOutsideChangeResponseDto | null;

  @ApiProperty({
    type: PatternChangeVerdictResponseDto,
    nullable: true,
    description:
      'Once Spotlight’s before/after verdict or harm watch on the merged config change of the pattern’s search ended: what it found, on how many runs. Kept until the pattern goes to another search or the change is undone',
  })
  readonly changeVerdict: PatternChangeVerdictResponseDto | null;

  @ApiProperty({
    type: PatternRouteResponseDto,
    nullable: true,
    description:
      'Where the fix went: a maintenance task, a station search, a memory or a memory change. A pattern about how the team works goes to the team when it surfaces. Its inbox notice is the change, and it settles from then',
  })
  readonly route: PatternRouteResponseDto | null;

  @ApiProperty({
    enum: PATTERN_FILING_KINDS,
    enumName: 'PatternFilingKind',
    description:
      'Where filing it sends the fix. A linked pattern goes where its link goes: one task, or one station search when a cause of the link is in the station config. Team means a pattern about how the team works. Nobody files it. It goes to the team when it surfaces',
  })
  readonly filesTo: PatternDto['filesTo'];

  @ApiProperty({
    type: [String],
    description:
      'The stations it is about: the station of its runs, or the stations its corrections were made at, most corrections first',
  })
  readonly stationIds: string[];

  @ApiProperty({
    type: PatternLinkResponseDto,
    nullable: true,
    description:
      'The pattern it is filed with, because their evidence overlaps (the same runs, tasks or failing command), and why. Filing either files both into one task or one station search; each settles by its own rule',
  })
  readonly link: PatternLinkResponseDto | null;

  @ApiProperty({
    type: LinkedPatternResponseDto,
    isArray: true,
    description:
      'The other patterns of the line filed together with it: its lead and the lead’s other linked patterns, or its own linked patterns',
  })
  readonly linked: LinkedPatternResponseDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'One station search, since one cause is in the station config',
    description:
      'Where its link goes, one task or one station search, and why in one short line; null while it is not linked',
  })
  readonly linkRoute: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'The line has no maintenance station that takes tasks, so it waits for one.',
    description:
      'Why it waits for the team while nothing routes it, in one sentence; null when Spotlight routes it by itself or another reason says why',
  })
  readonly waitingReason: string | null;

  @ApiProperty({
    type: PatternMergeResponseDto,
    isArray: true,
    description:
      'Patterns of corrections folded into this one as the same mistake, and why, the latest last',
  })
  readonly merges: PatternMergeResponseDto[];

  constructor(pattern: PatternDto) {
    this.id = pattern.id;
    this.lineId = pattern.lineId;
    this.key = pattern.key;
    this.summary = pattern.summary;
    this.type = pattern.type;
    this.state = pattern.state;
    this.rank = pattern.rank;
    this.seen = pattern.seen;
    this.tasks = pattern.tasks;
    this.recentSeen = pattern.recentSeen;
    this.recentTasks = pattern.recentTasks;
    this.lastSeenAt = pattern.lastSeenAt;
    this.surfacedAt = pattern.surfacedAt;
    this.fixingSince = pattern.fixingSince;
    this.searchEnd = pattern.searchEnd
      ? new PatternSearchEndResponseDto(pattern.searchEnd)
      : null;
    this.searchRefusal = pattern.searchRefusal
      ? new PatternSearchRefusalResponseDto(pattern.searchRefusal)
      : null;
    this.searchBlock = pattern.searchBlock
      ? new PatternSearchRefusalResponseDto(pattern.searchBlock)
      : null;
    this.searchPullRequest = pattern.searchPullRequest
      ? new PatternSearchPullRequestResponseDto(pattern.searchPullRequest)
      : null;
    this.configFix = pattern.configFix
      ? new PatternConfigFixResponseDto(pattern.configFix)
      : null;
    this.fixRevert = pattern.fixRevert
      ? new PatternFixRevertResponseDto(pattern.fixRevert)
      : null;
    this.handBack = pattern.handBack
      ? new PatternHandBackResponseDto(pattern.handBack)
      : null;
    this.fixProofs = pattern.fixProofs.map(
      (each) => new FixProofResponseDto(each),
    );
    this.dismissedUntil = pattern.dismissedUntil;
    this.dismissedReason = pattern.dismissedReason;
    this.verdictWait = pattern.verdictWait
      ? new PatternVerdictWaitResponseDto(pattern.verdictWait)
      : null;
    this.outsideChange = pattern.outsideChange
      ? new PatternOutsideChangeResponseDto(pattern.outsideChange)
      : null;
    this.changeVerdict = pattern.changeVerdict
      ? new PatternChangeVerdictResponseDto(pattern.changeVerdict)
      : null;
    this.route = pattern.route
      ? new PatternRouteResponseDto(pattern.route)
      : null;
    this.filesTo = pattern.filesTo;
    this.stationIds = [...pattern.stationIds];
    this.link = pattern.link ? new PatternLinkResponseDto(pattern.link) : null;
    this.linked = pattern.linked.map(
      (each) => new LinkedPatternResponseDto(each),
    );
    this.linkRoute = pattern.linkRoute;
    this.waitingReason = pattern.waitingReason;
    this.merges = pattern.merges.map(
      (each) => new PatternMergeResponseDto(each),
    );
  }
}

export class AddressedCorrectionsResponseDto {
  @ApiProperty({
    example: 1,
    description: 'The corrections of the pattern, all on one task',
  })
  readonly corrections: number;

  @ApiProperty({
    example: 'https://github.com/acme/api/pull/135',
    description:
      'The pull request of the corrected task that merged after its corrections',
  })
  readonly pullRequest: string;

  @ApiProperty({
    example: 5,
    description:
      'The other tasks that merged at the pattern’s stations after that pull request. No one corrected the same mistake on them',
  })
  readonly tasksSince: number;

  constructor(addressed: AddressedCorrectionsDto) {
    this.corrections = addressed.corrections;
    this.pullRequest = addressed.pullRequest;
    this.tasksSince = addressed.tasksSince;
  }
}

class CorrectionThresholdResponseDto {
  @ApiProperty({
    example: 3,
    description: 'The corrections it needs within the window to surface',
  })
  readonly seen: number;

  @ApiProperty({
    example: 2,
    description: 'The tasks those corrections must be on',
  })
  readonly tasks: number;

  @ApiProperty({
    example: 14,
    description: 'The days back that count, to the time of reading',
  })
  readonly withinDays: number;

  constructor(threshold: CorrectionThresholdDto) {
    this.seen = threshold.seen;
    this.tasks = threshold.tasks;
    this.withinDays = threshold.withinDays;
  }
}

class PatternFromCorrectionsResponseDto extends PatternBaseResponseDto {
  @ApiProperty({
    enum: ['corrections'],
    description:
      'People or reviewing agents corrected the agents for the same thing',
  })
  readonly source = 'corrections' as const;

  @ApiProperty({ type: HistoryCheckResponseDto, nullable: true })
  readonly historyCheck: HistoryCheckResponseDto | null;

  @ApiProperty({
    type: CorrectionRateChangeResponseDto,
    nullable: true,
    description:
      'How often people or reviewing agents corrected this in the 30 days before the fix against since, per run at its stations',
  })
  readonly fix: CorrectionRateChangeResponseDto | null;

  @ApiProperty({
    type: CorrectionThresholdResponseDto,
    description:
      'What surfaces the pattern for the team. Until then it is watched, and recentSeen and recentTasks count towards it',
  })
  readonly threshold: CorrectionThresholdResponseDto;

  @ApiProperty({
    type: AddressedCorrectionsResponseDto,
    nullable: true,
    description:
      'Set while the pattern proposes filing, all its corrections are on one task, a pull request of that task merged after them, and enough other tasks merged at its stations since with no new correction. The merged change possibly removed the cause: check it before filing',
  })
  readonly addressed: AddressedCorrectionsResponseDto | null;

  constructor(pattern: PatternFromCorrectionsDto) {
    super(pattern);
    this.threshold = new CorrectionThresholdResponseDto(pattern.threshold);
    this.addressed = pattern.addressed
      ? new AddressedCorrectionsResponseDto(pattern.addressed)
      : null;
    this.historyCheck = pattern.historyCheck
      ? new HistoryCheckResponseDto(pattern.historyCheck)
      : null;
    this.fix = pattern.fix
      ? new CorrectionRateChangeResponseDto(pattern.fix)
      : null;
  }
}

class UsageSettlingByRunsResponseDto {
  @ApiProperty({
    enum: ['runs'],
    description: 'It settles on a number of runs after the fix',
  })
  readonly window = 'runs' as const;

  @ApiProperty({
    example: 3,
    description: 'The priced runs since the fix that count towards settling',
  })
  readonly runs: number;

  @ApiProperty({
    example: 10,
    description: 'The runs it needs to settle',
  })
  readonly needs: number;

  @ApiProperty({
    enum: RUNS_WAITING_FOR,
    enumName: 'UsageWaitingFor',
    description:
      'What it waits for: runs-on-new-config while only runs on a station config other than the one it was found on count, runs once every run since the fix counts, another-task while its runs come from one task, time while the finding names no station config and no run counts before everyRunCountsAt',
  })
  readonly waitingFor: UsageSettlingByRunsDto['waitingFor'];

  @ApiProperty({
    example: '2026-12-12T10:00:00.000Z',
    description: 'From when every run since the fix counts, on any config',
  })
  readonly everyRunCountsAt: string;

  constructor(settling: UsageSettlingByRunsDto) {
    this.runs = settling.runs;
    this.needs = settling.needs;
    this.waitingFor = settling.waitingFor;
    this.everyRunCountsAt = settling.everyRunCountsAt;
  }
}

class UsageSettlingByTimeResponseDto {
  @ApiProperty({
    enum: ['time'],
    description:
      'It settles when a set time after the fix passes under its threshold',
  })
  readonly window = 'time' as const;

  @ApiProperty({
    example: 1,
    description: 'The runs since the fix that count against it',
  })
  readonly runs: number;

  @ApiProperty({
    example: 1,
    description:
      'The tasks of those runs, the count its threshold is measured in',
  })
  readonly tasks: number;

  @ApiProperty({
    example: '2026-12-12T10:00:00.000Z',
    description: 'When it settles if it stays under its threshold until then',
  })
  readonly settlesAt: string;

  constructor(settling: UsageSettlingByTimeDto) {
    this.runs = settling.runs;
    this.tasks = settling.tasks;
    this.settlesAt = settling.settlesAt;
  }
}

type UsageSettlingResponseDto =
  | UsageSettlingByRunsResponseDto
  | UsageSettlingByTimeResponseDto;

const settlingToResponse = (
  settling: PatternFromUsageDto['settling'],
): UsageSettlingResponseDto | null => {
  if (!settling) {
    return null;
  }

  return settling.window === 'runs'
    ? new UsageSettlingByRunsResponseDto(settling)
    : new UsageSettlingByTimeResponseDto(settling);
};

@ApiExtraModels(UsageSettlingByRunsResponseDto, UsageSettlingByTimeResponseDto)
class PatternFromUsageResponseDto extends PatternBaseResponseDto {
  @ApiProperty({
    enum: ['usage'],
    description: 'A detector found it in the runs',
  })
  readonly source = 'usage' as const;

  @ApiProperty({ enum: USAGE_DETECTORS, enumName: 'UsageDetector' })
  readonly detector: PatternFromUsageDto['detector'];

  @ApiProperty({
    example: 'station_1',
    description: 'The station the pattern is about',
  })
  readonly stationId: string;

  @ApiProperty({ type: UsageFindingResponseDto })
  readonly finding: UsageFindingResponseDto;

  @ApiProperty({
    oneOf: [
      { $ref: getSchemaPath(UsageSettlingByRunsResponseDto) },
      { $ref: getSchemaPath(UsageSettlingByTimeResponseDto) },
    ],
    nullable: true,
    description:
      'How far the fix is from settling. Null when it is not fixing, or when it settles by a memory review instead',
  })
  readonly settling: UsageSettlingResponseDto | null;

  constructor(pattern: PatternFromUsageDto) {
    super(pattern);
    this.detector = pattern.detector;
    this.stationId = pattern.stationId;
    this.finding = new UsageFindingResponseDto(pattern.finding);
    this.settling = settlingToResponse(pattern.settling);
  }
}

export type PatternResponseDto =
  | PatternFromCorrectionsResponseDto
  | PatternFromUsageResponseDto;

const patternToResponse = (pattern: PatternDto): PatternResponseDto =>
  pattern.source === 'usage'
    ? new PatternFromUsageResponseDto(pattern)
    : new PatternFromCorrectionsResponseDto(pattern);

const PATTERN_SCHEMA = {
  oneOf: [
    { $ref: getSchemaPath(PatternFromCorrectionsResponseDto) },
    { $ref: getSchemaPath(PatternFromUsageResponseDto) },
  ],
  discriminator: {
    propertyName: 'source',
    mapping: {
      corrections: getSchemaPath(PatternFromCorrectionsResponseDto),
      usage: getSchemaPath(PatternFromUsageResponseDto),
    },
  },
};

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

const FILING_BLOCK = {
  enum: [...FILING_BLOCKS, null],
  nullable: true,
  type: String,
  example: 'slots-full',
  description:
    'What stops the caller filing the pattern now: may-not-file when they are neither a member of the team nor an admin of its workspace, not-waiting when it does not wait for the team or is about how the team works, which is never filed, search-asked while a station search for it is being asked for, search-refused while the station refused the search Spotlight asked for and Spotlight asks again by itself, no-station when the line has no work station to file a task at, slots-full when every maintenance slot of the line holds an open task. Null when it can be filed',
};

const MAY_CHANGE_PATTERN = {
  description:
    'The caller may dismiss the pattern and unlink it: they are a member of the team or an admin of its workspace',
};

const FIX_LANDED_AGAIN = {
  type: PatternFixLandedAgainResponseDto,
  nullable: true,
  description:
    'How the pattern was fixed again after a person reverted its fix, while that fix is checked or once it held. Null when no fix of its task was reverted, or while it waits for the team: fixRevert says so then',
};

export class PatternFromCorrectionsDetailResponseDto {
  @ApiProperty({ enum: ['corrections'] })
  readonly source = 'corrections' as const;

  @ApiProperty({ type: PatternFromCorrectionsResponseDto })
  readonly pattern: PatternFromCorrectionsResponseDto;

  @ApiProperty(FILING_BLOCK)
  readonly filingBlock: FilingBlock | null;

  @ApiProperty(MAY_CHANGE_PATTERN)
  readonly mayChange: boolean;

  @ApiProperty(FIX_LANDED_AGAIN)
  readonly fixLandedAgain: PatternFixLandedAgainResponseDto | null;

  @ApiProperty({ type: CorrectionResponseDto, isArray: true })
  readonly corrections: CorrectionResponseDto[];

  constructor(detail: PatternFromCorrectionsDetailDto) {
    this.pattern = new PatternFromCorrectionsResponseDto(detail.pattern);
    this.filingBlock = detail.filingBlock;
    this.mayChange = detail.mayChange;
    this.fixLandedAgain =
      detail.fixLandedAgain &&
      new PatternFixLandedAgainResponseDto(detail.fixLandedAgain);
    this.corrections = detail.corrections.map(
      (each) => new CorrectionResponseDto(each),
    );
  }
}

export class PatternFromUsageDetailResponseDto {
  @ApiProperty({ enum: ['usage'] })
  readonly source = 'usage' as const;

  @ApiProperty({ type: PatternFromUsageResponseDto })
  readonly pattern: PatternFromUsageResponseDto;

  @ApiProperty(FILING_BLOCK)
  readonly filingBlock: FilingBlock | null;

  @ApiProperty(MAY_CHANGE_PATTERN)
  readonly mayChange: boolean;

  @ApiProperty(FIX_LANDED_AGAIN)
  readonly fixLandedAgain: PatternFixLandedAgainResponseDto | null;

  constructor(detail: PatternFromUsageDetailDto) {
    this.pattern = new PatternFromUsageResponseDto(detail.pattern);
    this.filingBlock = detail.filingBlock;
    this.mayChange = detail.mayChange;
    this.fixLandedAgain =
      detail.fixLandedAgain &&
      new PatternFixLandedAgainResponseDto(detail.fixLandedAgain);
  }
}

export type PatternDetailResponseDto =
  | PatternFromCorrectionsDetailResponseDto
  | PatternFromUsageDetailResponseDto;

export const patternDetailToResponse = (
  detail: PatternDetailDto,
): PatternDetailResponseDto =>
  detail.source === 'usage'
    ? new PatternFromUsageDetailResponseDto(detail)
    : new PatternFromCorrectionsDetailResponseDto(detail);

export const PATTERN_DETAIL_SCHEMA = {
  oneOf: [
    { $ref: getSchemaPath(PatternFromCorrectionsDetailResponseDto) },
    { $ref: getSchemaPath(PatternFromUsageDetailResponseDto) },
  ],
  discriminator: {
    propertyName: 'source',
    mapping: {
      corrections: getSchemaPath(PatternFromCorrectionsDetailResponseDto),
      usage: getSchemaPath(PatternFromUsageDetailResponseDto),
    },
  },
};

export class CorrectionRetractionResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The team member who retracted it; null when a person dismissed its review on GitHub',
  })
  readonly by: string | null;

  @ApiProperty({ example: '2026-11-20T10:00:00.000Z' })
  readonly at: string;

  constructor(retraction: { by: string | null; at: string }) {
    this.by = retraction.by;
    this.at = retraction.at;
  }
}

export class TaskCorrectionResponseDto {
  @ApiProperty({ example: 'corr_1' })
  readonly id: string;

  @ApiProperty({ enum: CORRECTION_SOURCES, enumName: 'CorrectionSource' })
  readonly source: TaskCorrectionDto['source'];

  @ApiProperty({ type: String, nullable: true })
  readonly text: string | null;

  @ApiProperty({ example: '2026-11-20T10:00:00.000Z' })
  readonly at: string;

  @ApiProperty({
    description:
      'The team took it back as no fault of the agent’s: it no longer counts against the run, its patterns or readings',
  })
  readonly retracted: boolean;

  @ApiProperty({
    type: CorrectionRetractionResponseDto,
    nullable: true,
    description:
      'Who last retracted it and when, kept after an undo; null when it was never retracted',
  })
  readonly retraction: CorrectionRetractionResponseDto | null;

  @ApiProperty({
    description:
      'GitHub never said whether the base moved under its run, so Spotlight stopped asking; it still counts against the run',
  })
  readonly causeUnknown: boolean;

  @ApiProperty({
    description:
      'The caller may retract it, or undo that: they are a member of the team or an admin of its workspace',
  })
  readonly mayChange: boolean;

  constructor(correction: TaskCorrectionDto) {
    this.id = correction.id;
    this.source = correction.source;
    this.text = correction.text;
    this.at = correction.at;
    this.retracted = correction.retracted;
    this.retraction =
      correction.retraction &&
      new CorrectionRetractionResponseDto(correction.retraction);
    this.causeUnknown = correction.causeUnknown;
    this.mayChange = correction.mayChange;
  }
}

@ApiExtraModels(
  PatternFromCorrectionsDetailResponseDto,
  PatternFromUsageDetailResponseDto,
)
export class TaskMaintenanceResponseDto {
  @ApiProperty({
    oneOf: PATTERN_DETAIL_SCHEMA.oneOf,
    nullable: true,
    description: 'The pattern the task was filed to fix, when it was',
  })
  readonly fixes: PatternDetailResponseDto | null;

  constructor(detail: PatternDetailDto | null) {
    this.fixes = detail ? patternDetailToResponse(detail) : null;
  }
}

export class GroupingSpendResponseDto {
  @ApiProperty({ example: '2026-11' })
  readonly month: string;

  @ApiProperty({ example: 1.25 })
  readonly spentUsd: number;

  @ApiProperty({
    example: 10,
    description: `The team's monthly cap: ${GROUPING_CAP_PER_LINE_USD} USD for each of its lines, at least one`,
  })
  readonly capUsd: number;

  @ApiProperty({ example: 2, description: 'The lines of the team' })
  readonly lines: number;

  @ApiProperty({
    example: 0,
    description:
      'Tasks whose corrections wait for next month to be grouped, because the team spent its cap',
  })
  readonly heldTasks: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: null,
    description:
      'When held tasks are grouped: the start of next month, or null when none waits',
  })
  readonly heldUntil: string | null;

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

  constructor(spend: GroupingSpendDto) {
    this.month = spend.month;
    this.spentUsd = spend.spentUsd;
    this.capUsd = spend.capUsd;
    this.lines = spend.lines;
    this.heldTasks = spend.heldTasks;
    this.heldUntil = spend.heldUntil;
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

@ApiExtraModels(PatternFromCorrectionsResponseDto, PatternFromUsageResponseDto)
export class LineMaintenanceResponseDto {
  @ApiProperty({ example: 'line_1' })
  readonly lineId: string;

  @ApiProperty({ description: 'Whether patterns surface on this line' })
  readonly enabled: boolean;

  @ApiProperty({
    description: 'Whether codebase patterns are filed as tasks without asking',
  })
  readonly automatic: boolean;

  @ApiProperty({
    description:
      'Whether station patterns go to a station search without asking, under Spotlight as the asker',
  })
  readonly searches: boolean;

  @ApiProperty({ example: 2 })
  readonly maxOpen: number;

  @ApiProperty({ example: 1, description: 'Maintenance tasks open now' })
  readonly open: number;

  @ApiProperty({
    example: 1,
    description:
      'How many station searches the line asks for by itself at once, apart from its maintenance tasks',
  })
  readonly searchMaxOpen: number;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Build',
    description: 'The station maintenance tasks are filed at',
  })
  readonly station: string | null;

  @ApiProperty({
    description:
      'Whether code fixes wait for a maintenance station, because the line has several work stations and names none; station patterns still go to searches',
  })
  readonly needsStation: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      "Glossary can't open pull requests; its fixes reach one only through Fixes.",
    description:
      'What a person should know about the maintenance station, as when it cannot open a pull request itself. None when it opens one itself',
  })
  readonly stationWarning: string | null;

  @ApiProperty({
    enum: STATION_DELIVERIES,
    enumName: 'StationDelivers',
    nullable: true,
    description:
      'How a maintenance task at the maintenance station reaches a pull request: the station opens it itself, a station it passes the task to does, or none can. None when the line has no maintenance station',
  })
  readonly stationDelivers: StationDelivers | null;

  @ApiProperty({
    type: CorrectionRateChangeResponseDto,
    description:
      'Corrections per run on the line in the last 30 days against the 30 before',
  })
  readonly correctionRate: CorrectionRateChangeResponseDto;

  @ApiProperty({
    description:
      'Corrections on the line in the last 30 days that no run could take',
  })
  readonly withoutRun: number;

  @ApiProperty({ type: MaintenanceMeasuresResponseDto })
  readonly measures: MaintenanceMeasuresResponseDto;

  @ApiProperty({ type: 'array', items: PATTERN_SCHEMA })
  readonly patterns: PatternResponseDto[];

  constructor(line: LineMaintenanceDto) {
    this.lineId = line.lineId;
    this.enabled = line.enabled;
    this.automatic = line.automatic;
    this.searches = line.searches;
    this.maxOpen = line.maxOpen;
    this.open = line.open;
    this.searchMaxOpen = line.searchMaxOpen;
    this.station = line.station;
    this.needsStation = line.needsStation;
    this.stationWarning = line.stationWarning;
    this.stationDelivers = line.stationDelivers;
    this.measures = new MaintenanceMeasuresResponseDto(line.measures);
    this.correctionRate = new CorrectionRateChangeResponseDto(
      line.correctionRate,
    );
    this.withoutRun = line.withoutRun;
    this.patterns = line.patterns.map(patternToResponse);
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

  @ApiProperty({
    enum: CORRECTION_UNCHECKABLE_REASONS,
    enumName: 'CorrectionUncheckable',
    nullable: true,
    description:
      'Why a history check cannot check the correction, or null when it has a commit pair',
  })
  readonly uncheckable: CheckCorrectionDto['uncheckable'];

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
    this.uncheckable = correction.uncheckable;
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

export class PatternTaskStationResponseDto {
  @ApiProperty({ example: 'station_build' })
  readonly id: string;

  @ApiProperty({ example: 'Implementation' })
  readonly name: string;

  @ApiProperty({
    enum: STATION_DELIVERIES,
    enumName: 'StationDelivers',
    description:
      'How a maintenance task here can end in a pull request: the station opens it itself, a station it passes the task to does, or none can. Filing at a station that never can is refused',
  })
  readonly delivers: StationDelivers;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'What a person filing a task here should know about how it reaches a pull request. None when the station opens one itself',
  })
  readonly note: string | null;

  constructor(station: PatternTaskDraftDto['stations'][number]) {
    this.id = station.id;
    this.name = station.name;
    this.delivers = station.delivers;
    this.note = station.note;
  }
}

export class PatternTaskDraftResponseDto {
  @ApiProperty({
    example:
      'Stop handing over work that fails its check: Implementation hands over work that fails npm test in api, on 3 tasks in 14 days',
  })
  readonly title: string;

  @ApiProperty({
    description:
      'The brief Spotlight writes for the task, in Markdown, with the evidence of the pattern',
  })
  readonly description: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'station_build',
    description:
      'The maintenance station of the line, where the task goes unless a person chooses another. None when the line names none',
  })
  readonly stationId: string | null;

  @ApiProperty({
    type: PatternTaskStationResponseDto,
    isArray: true,
    description: 'The work stations of the line, in their order on the line',
  })
  readonly stations: PatternTaskStationResponseDto[];

  @ApiProperty({
    type: AddressedCorrectionsResponseDto,
    nullable: true,
    description:
      'Set when the pull request of the corrected task possibly removed the cause, as on the pattern',
  })
  readonly addressed: AddressedCorrectionsResponseDto | null;

  constructor(draft: PatternTaskDraftDto) {
    this.title = draft.title;
    this.description = draft.description;
    this.stationId = draft.stationId;
    this.stations = draft.stations.map(
      (each) => new PatternTaskStationResponseDto(each),
    );
    this.addressed = draft.addressed
      ? new AddressedCorrectionsResponseDto(draft.addressed)
      : null;
  }
}

class LessonEvidenceResponseDto {
  @ApiProperty({ enum: LESSON_SOURCES, enumName: 'LessonSource' })
  readonly source: LessonEvidenceDto['source'];

  @ApiProperty({
    example: 'https://github.com/acme/config/pull/12',
    description: 'What it points at: a search, a pull request, a canary',
  })
  readonly ref: string;

  @ApiProperty({ example: '2026-12-03T09:12:40.120Z' })
  readonly at: string;

  @ApiProperty({
    description:
      'False for the gate’s results, which a search’s proposers never see',
  })
  readonly proposerVisible: boolean;

  @ApiProperty({
    enum: LESSON_VERDICTS,
    enumName: 'LessonVerdict',
    nullable: true,
    description: 'What it says about the change; null for a note',
  })
  readonly finding: LessonEvidenceDto['finding'];

  @ApiProperty({ example: 'Passed the held-out gate and was picked.' })
  readonly note: string;

  constructor(evidence: LessonEvidenceDto) {
    this.source = evidence.source;
    this.ref = evidence.ref;
    this.at = evidence.at;
    this.proposerVisible = evidence.proposerVisible;
    this.finding = evidence.finding;
    this.note = evidence.note;
  }
}

class LessonDiffResponseDto {
  @ApiProperty({ example: 'prompt' })
  readonly part: string;

  @ApiProperty({ type: String, nullable: true, example: null })
  readonly name: string | null;

  @ApiProperty({ enum: ['added', 'removed', 'changed'] })
  readonly kind: 'added' | 'removed' | 'changed';

  @ApiProperty({ type: String, nullable: true })
  readonly was: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly now: string | null;

  constructor(diff: NonNullable<LessonDto['change']>['diff'][number]) {
    this.part = diff.part;
    this.name = diff.name;
    this.kind = diff.kind;
    this.was = diff.was;
    this.now = diff.now;
  }
}

class LessonChangeResponseDto {
  @ApiProperty({ description: 'The search candidate that made the change' })
  readonly candidateId: string;

  @ApiProperty({
    example:
      'Telling the agent the shell tool is `shell` stops it calling `bash`.',
  })
  readonly hypothesis: string;

  @ApiProperty({ type: [LessonDiffResponseDto] })
  readonly diff: LessonDiffResponseDto[];

  constructor(change: NonNullable<LessonDto['change']>) {
    this.candidateId = change.candidateId;
    this.hypothesis = change.hypothesis;
    this.diff = change.diff.map((each) => new LessonDiffResponseDto(each));
  }
}

export class LessonResponseDto {
  @ApiProperty()
  readonly id: string;

  @ApiProperty({ enum: LESSON_SCOPES, enumName: 'LessonScope' })
  readonly scope: LessonDto['scope'];

  @ApiProperty({ enum: LESSON_KINDS, enumName: 'LessonKind' })
  readonly kind: LessonDto['kind'];

  @ApiProperty()
  readonly lineId: string;

  @ApiProperty({ type: String, nullable: true })
  readonly stationId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The pattern whose search taught it',
  })
  readonly patternId: string | null;

  @ApiProperty({ example: 'failing-tool-call' })
  readonly failureMode: string;

  @ApiProperty({
    enum: LESSON_COMPONENTS,
    enumName: 'LessonComponent',
    nullable: true,
    description: 'The part of the station config the change touched',
  })
  readonly component: LessonDto['component'];

  @ApiProperty({ description: 'When it applies, in one sentence' })
  readonly cue: string;

  @ApiProperty({ description: 'What to do or avoid, in one sentence' })
  readonly lesson: string;

  @ApiProperty({ type: LessonChangeResponseDto, nullable: true })
  readonly change: LessonChangeResponseDto | null;

  @ApiProperty({ type: [LessonEvidenceResponseDto] })
  readonly evidence: LessonEvidenceResponseDto[];

  @ApiProperty({
    enum: LESSON_VERDICTS,
    enumName: 'LessonVerdict',
    description:
      'Derived from the evidence: the strongest, the newest among equals',
  })
  readonly verdict: LessonDto['verdict'];

  @ApiProperty({
    enum: LESSON_CONFIDENCES,
    enumName: 'LessonConfidence',
    description: 'Derived from the evidence; only a canary gives high',
  })
  readonly confidence: LessonDto['confidence'];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The lesson with the same scope, failure mode, component and cue that replaces it',
  })
  readonly supersededBy: string | null;

  @ApiProperty({ example: '2026-12-03T09:12:40.120Z' })
  readonly lastEvidenceAt: string;

  constructor(lesson: LessonDto) {
    this.id = lesson.id;
    this.scope = lesson.scope;
    this.kind = lesson.kind;
    this.lineId = lesson.lineId;
    this.stationId = lesson.stationId;
    this.patternId = lesson.patternId;
    this.failureMode = lesson.failureMode;
    this.component = lesson.component;
    this.cue = lesson.cue;
    this.lesson = lesson.lesson;
    this.change = lesson.change && new LessonChangeResponseDto(lesson.change);
    this.evidence = lesson.evidence.map(
      (each) => new LessonEvidenceResponseDto(each),
    );
    this.verdict = lesson.verdict;
    this.confidence = lesson.confidence;
    this.supersededBy = lesson.supersededBy;
    this.lastEvidenceAt = lesson.lastEvidenceAt;
  }
}
