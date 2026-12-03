import { ApiProperty } from '@nestjs/swagger';
import type {
  CanaryArmDto,
  CanaryDto,
  CanaryGuardDto,
  CanaryPullRequestDto,
} from '@replays/application/dto/canaries.dto';
import { CANARY_GUARDS } from '@replays/domain/services/canary-reading';
import {
  CANARY_AIMS,
  CANARY_ENDINGS,
  CANARY_PASSES,
  CANARY_STATES,
} from '@replays/domain/value-objects/canary-state';

class CanaryCountResponseDto {
  @ApiProperty()
  readonly count: number;

  @ApiProperty()
  readonly of: number;

  constructor(count: { count: number; of: number }) {
    this.count = count.count;
    this.of = count.of;
  }
}

class CanaryPullRequestResponseDto {
  @ApiProperty({ description: 'The pull request on the code host' })
  readonly url: string;

  @ApiProperty()
  readonly number: number;

  constructor(pullRequest: CanaryPullRequestDto) {
    this.url = pullRequest.url;
    this.number = pullRequest.number;
  }
}

export class CanaryGuardResponseDto {
  @ApiProperty({ enum: CANARY_GUARDS })
  readonly guard: string;

  @ApiProperty({ type: CanaryCountResponseDto })
  readonly live: CanaryCountResponseDto;

  @ApiProperty({ type: CanaryCountResponseDto })
  readonly variant: CanaryCountResponseDto;

  @ApiProperty({
    description: 'The new config’s rate minus live’s: below 0 is better',
  })
  readonly difference: number;

  @ApiProperty({
    description:
      'The always-valid bounds on the difference; the canary passes once every guard’s upper bound is under the margin, and fails once a lower bound is over it',
  })
  readonly lower: number;

  @ApiProperty()
  readonly upper: number;

  @ApiProperty({
    description:
      'The one-sided upper bound at the fixed horizon, which a pattern canary reads once, when its window ends',
  })
  readonly upperAtEnd: number;

  constructor(guard: CanaryGuardDto) {
    this.guard = guard.guard;
    this.live = new CanaryCountResponseDto(guard.live);
    this.variant = new CanaryCountResponseDto(guard.variant);
    this.difference = guard.difference;
    this.lower = guard.lower;
    this.upper = guard.upper;
    this.upperAtEnd = guard.upperAtEnd;
  }
}

export class CanaryArmResponseDto {
  @ApiProperty({ description: 'Task runs ordered on the arm' })
  readonly runs: number;

  @ApiProperty({ description: 'Of those, the ones whose outcome is known' })
  readonly settled: number;

  @ApiProperty({ description: 'Of those, the ones whose cost is known' })
  readonly costed: number;

  @ApiProperty({ description: 'What its costed runs cost, in the currency' })
  readonly spent: number;

  constructor(arm: CanaryArmDto) {
    this.runs = arm.runs;
    this.settled = arm.settled;
    this.costed = arm.costed;
    this.spent = arm.spent;
  }
}

export class CanaryResponseDto {
  @ApiProperty()
  readonly canaryId: string;

  @ApiProperty()
  readonly lineId: string;

  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({ description: 'The config pull request whose config it runs' })
  readonly pullRequestId: string;

  @ApiProperty({
    type: CanaryPullRequestResponseDto,
    nullable: true,
    description:
      'Where that pull request is on the code host; null until Spotlight has opened it',
  })
  readonly pullRequest: CanaryPullRequestResponseDto | null;

  @ApiProperty()
  readonly searchId: string;

  @ApiProperty({ enum: CANARY_STATES })
  readonly state: string;

  @ApiProperty({
    enum: CANARY_AIMS,
    description:
      'What it must show to pass: the pattern its search was asked for going down on the pattern’s own signal, or, without that signal, no worse than live',
  })
  readonly aim: string;

  @ApiProperty({ description: 'The share of the station’s tasks it runs on' })
  readonly share: number;

  @ApiProperty({
    description:
      'How much worse than live a guard’s rate may be, fixed when it started',
  })
  readonly margin: number;

  @ApiProperty({
    description:
      'How much worse than live a quality guard may be for a pattern canary to pass at medium confidence, sized to the station’s volume when it started',
  })
  readonly harmMargin: number;

  @ApiProperty()
  readonly alpha: number;

  @ApiProperty({
    description:
      'When the station’s volume should let it decide, estimated when it started',
  })
  readonly decidableBy: string;

  @ApiProperty({ enum: CANARY_PASSES })
  readonly onPass: string;

  @ApiProperty({
    description:
      'The most the new config may spend over what live would have on the same runs',
  })
  readonly ceiling: number;

  @ApiProperty()
  readonly currency: string;

  @ApiProperty({
    example: 'review:octocat',
    description:
      'person:<user id>, review:<GitHub login>, or spotlight when Spotlight started it for a change no replay can prove',
  })
  readonly approvedBy: string;

  @ApiProperty()
  readonly startedAt: string;

  @ApiProperty()
  readonly endsAt: string;

  @ApiProperty({ type: String, nullable: true })
  readonly endedAt: string | null;

  @ApiProperty({ enum: [...CANARY_ENDINGS, null], nullable: true })
  readonly ending: string | null;

  @ApiProperty({
    type: String,
    enum: ['high', 'medium', null],
    nullable: true,
    description:
      'How sure its verdict is: high only on always-valid bounds and the strict margin, medium for a pass on the wider margin or at the window end and for a window that ended before the pattern clearly went down; null while running, stopped or otherwise unclear',
  })
  readonly confidence: string | null;

  @ApiProperty({ type: String, nullable: true })
  readonly readAt: string | null;

  @ApiProperty({ type: CanaryArmResponseDto, nullable: true })
  readonly live: CanaryArmResponseDto | null;

  @ApiProperty({ type: CanaryArmResponseDto, nullable: true })
  readonly variant: CanaryArmResponseDto | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'What the new config’s runs cost over as many live runs, estimated',
  })
  readonly extraCost: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The least that extra spend can be at the canary’s error rate; the canary fails on cost once it is over the ceiling',
  })
  readonly extraCostAtLeast: number | null;

  @ApiProperty({ type: CanaryGuardResponseDto, isArray: true })
  readonly guards: CanaryGuardResponseDto[];

  @ApiProperty({
    type: String,
    enum: ['signal', 'corrections', null],
    nullable: true,
    description:
      'Where the pattern guard comes from: the pattern’s per-run signal, or corrections of the run; null while it has no pattern guard',
  })
  readonly patternFrom: string | null;

  @ApiProperty({
    type: String,
    enum: ['continue', 'pass', 'fail', 'pattern-unclear', 'unclear', null],
    nullable: true,
  })
  readonly decision: string | null;

  constructor(canary: CanaryDto) {
    this.canaryId = canary.canaryId;
    this.lineId = canary.lineId;
    this.stationId = canary.stationId;
    this.pullRequestId = canary.pullRequestId;
    this.pullRequest =
      canary.pullRequest === null
        ? null
        : new CanaryPullRequestResponseDto(canary.pullRequest);
    this.searchId = canary.searchId;
    this.state = canary.state;
    this.aim = canary.aim;
    this.share = canary.share;
    this.margin = canary.margin;
    this.harmMargin = canary.harmMargin;
    this.alpha = canary.alpha;
    this.decidableBy = canary.decidableBy;
    this.onPass = canary.onPass;
    this.ceiling = canary.ceiling;
    this.currency = canary.currency;
    this.approvedBy = canary.approvedBy;
    this.startedAt = canary.startedAt;
    this.endsAt = canary.endsAt;
    this.endedAt = canary.endedAt;
    this.ending = canary.ending;
    this.confidence = canary.confidence;
    this.readAt = canary.readAt;
    this.live = canary.live && new CanaryArmResponseDto(canary.live);
    this.variant = canary.variant && new CanaryArmResponseDto(canary.variant);
    this.extraCost = canary.extraCost;
    this.extraCostAtLeast = canary.extraCostAtLeast;
    this.guards = canary.guards.map((each) => new CanaryGuardResponseDto(each));
    this.patternFrom = canary.patternFrom;
    this.decision = canary.decision;
  }
}

export class StartCanaryRequestDto {
  @ApiProperty({
    required: false,
    type: Number,
    nullable: true,
    minimum: 1,
    description:
      'How many days the canary should run, at least as many as the station’s volume needs and at most the line’s window; leave it out for as long as the volume needs, or for the whole window after a canary that ended before the pattern clearly went down. Ignored while the pull request’s canary still runs.',
  })
  readonly days?: number | null;
}

export class CanariesResponseDto {
  @ApiProperty({ type: CanaryResponseDto, isArray: true })
  readonly items: CanaryResponseDto[];

  constructor(canaries: readonly CanaryDto[]) {
    this.items = canaries.map((each) => new CanaryResponseDto(each));
  }
}
