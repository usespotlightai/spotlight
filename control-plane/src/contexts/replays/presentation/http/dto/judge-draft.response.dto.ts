import { ApiProperty } from '@nestjs/swagger';
import type {
  DraftProposedText,
  AcceptedDraftText,
  DraftRunText,
  JudgeDraftText,
  SentBackDraftText,
} from '@replays/application/rendering/judge-draft.text';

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

  constructor(pattern: { readonly id: string; readonly key: string }) {
    this.id = pattern.id;
    this.key = pattern.key;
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
      'The must-hold claim drafted from the pattern; null when a claim of the judge already checks it',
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
    description: 'The claim reworded to hold only where the task asks for it',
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

  @ApiProperty({ description: 'False once it closed or failed to open' })
  readonly open: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why Spotlight could not open it, as a sentence',
  })
  readonly failed: string | null;

  constructor(proposed: DraftProposedText) {
    this.url = proposed.url;
    this.open = proposed.open;
    this.failed = proposed.failed;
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
      'Set when the judge fails work people accepted on a claim Spotlight can reword',
  })
  readonly accepted: AcceptedDraftResponseDto | null;

  @ApiProperty({
    description:
      'Whether the draft changes a claim: POST the station’s judge-draft/pull-request to propose it',
  })
  readonly proposable: boolean;

  @ApiProperty({
    type: DraftProposedResponseDto,
    nullable: true,
    description:
      'The config pull request a person opened from this draft; null while none was',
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
