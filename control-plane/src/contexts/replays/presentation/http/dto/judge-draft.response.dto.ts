import { ApiProperty } from '@nestjs/swagger';
import type {
  DraftProposedText,
  AcceptedDraftText,
  DraftRunText,
  JudgeDraftText,
  SentBackDraftText,
} from '@replays/application/rendering/judge-draft.text';
import {
  CONFIG_PULL_REQUEST_STATES,
  type ConfigPullRequestState,
} from '@replays/domain/value-objects/config-pull-request-state';

class DraftRunResponseDto {
  @ApiProperty({ description: 'The first run' })
  readonly runId: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Its task’s title; null when Spotlight no longer has it',
  })
  readonly title: string | null;

  constructor(run: DraftRunText) {
    this.runId = run.runId;
    this.title = run.title;
  }
}

class DraftPatternResponseDto {
  @ApiProperty({ description: 'The correction pattern' })
  readonly id: string;

  @ApiProperty({ description: 'Its key', example: 'api-spec-not-updated' })
  readonly key: string;

  @ApiProperty({ description: 'What people corrected, as one sentence' })
  readonly summary: string;

  constructor(pattern: NonNullable<SentBackDraftText['pattern']>) {
    this.id = pattern.id;
    this.key = pattern.key;
    this.summary = pattern.summary;
  }
}

class SentBackDraftResponseDto {
  @ApiProperty({
    type: [DraftRunResponseDto],
    description:
      'The first runs people sent back whose own work the judge passed, on the reading’s replay',
  })
  readonly runs: readonly DraftRunResponseDto[];

  @ApiProperty({
    type: DraftPatternResponseDto,
    nullable: true,
    description:
      'The correction pattern of the station that corrects most of those runs’ tasks; null when none does',
  })
  readonly pattern: DraftPatternResponseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The must-hold claim drafted from the pattern; null when a claim of the judge already checks it, too few of the runs show it, or the pattern names no work left out',
  })
  readonly claim: string | null;

  constructor(draft: SentBackDraftText) {
    this.runs = draft.runs.map((each) => new DraftRunResponseDto(each));
    this.pattern = draft.pattern && new DraftPatternResponseDto(draft.pattern);
    this.claim = draft.claim;
  }
}

class AcceptedDraftResponseDto {
  @ApiProperty({
    type: [DraftRunResponseDto],
    description:
      'The first runs people accepted whose replays the judge failed on the claim',
  })
  readonly runs: readonly DraftRunResponseDto[];

  @ApiProperty({ description: 'The judge’s claim it fails accepted work on' })
  readonly claim: string;

  @ApiProperty({
    description: 'The claim limited to hold only where the task asks for it',
  })
  readonly rewrite: string;

  constructor(draft: AcceptedDraftText) {
    this.runs = draft.runs.map((each) => new DraftRunResponseDto(each));
    this.claim = draft.claim;
    this.rewrite = draft.rewrite;
  }
}

class DraftProposedResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Its link on the host; null until the host has opened it',
  })
  readonly url: string | null;

  @ApiProperty({
    enum: CONFIG_PULL_REQUEST_STATES,
    description: 'Where the pull request is',
  })
  readonly state: ConfigPullRequestState;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why Spotlight cannot open it yet (blocked) or could not open it (failed), as one sentence; null in any other state',
  })
  readonly reason: string | null;

  constructor(proposed: DraftProposedText) {
    this.url = proposed.url;
    this.state = proposed.state;
    this.reason = proposed.reason;
  }
}

export class JudgeDraftResponseDto {
  @ApiProperty({
    type: SentBackDraftResponseDto,
    nullable: true,
    description: 'Set when the judge passes work people sent back',
  })
  readonly sentBack: SentBackDraftResponseDto | null;

  @ApiProperty({
    type: AcceptedDraftResponseDto,
    nullable: true,
    description:
      'Set when the judge fails work people accepted on a claim Spotlight can limit to where the task asks for it',
  })
  readonly accepted: AcceptedDraftResponseDto | null;

  @ApiProperty({
    description:
      'Whether a person can propose the draft now: POST the station’s judge-draft/pull-request. False while it changes no claim, while its pull request is open or merged, or while another config pull request is open at the station',
  })
  readonly proposable: boolean;

  @ApiProperty({
    type: DraftProposedResponseDto,
    nullable: true,
    description:
      'The config pull request of the last take of this draft; null while no person took it',
  })
  readonly proposed: DraftProposedResponseDto | null;

  constructor(draft: JudgeDraftText) {
    this.sentBack =
      draft.sentBack && new SentBackDraftResponseDto(draft.sentBack);
    this.accepted =
      draft.accepted && new AcceptedDraftResponseDto(draft.accepted);
    this.proposable = draft.proposable;
    this.proposed =
      draft.proposed && new DraftProposedResponseDto(draft.proposed);
  }
}
