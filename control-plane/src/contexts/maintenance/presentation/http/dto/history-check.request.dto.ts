import {
  CHECK_OUTCOMES,
  MAX_CHECKED_COMMITS,
  MAX_CHECKED_PATH,
  MAX_CHECKED_PATHS,
} from '@maintenance/domain/value-objects/history-check';
import { ApiProperty } from '@nestjs/swagger';

export class CheckedCorrectionRequestDto {
  @ApiProperty({ example: 'corr_1' })
  readonly correctionId!: string;

  @ApiProperty({ enum: CHECK_OUTCOMES, enumName: 'CorrectionCheckOutcome' })
  readonly outcome!: string;

  @ApiProperty({
    type: String,
    isArray: true,
    maxItems: MAX_CHECKED_PATHS,
    maxLength: MAX_CHECKED_PATH,
    example: ['src/settings.ts'],
    description: 'Paths the check flagged',
  })
  readonly paths!: readonly string[];

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    example: 0,
    description: `Paths the check flagged past the first ${MAX_CHECKED_PATHS}, or longer than ${MAX_CHECKED_PATH} characters, which it left out`,
  })
  readonly pathsOmitted!: number;
}

export class CheckedCommitRequestDto {
  @ApiProperty({ example: 'acme/api' })
  readonly repository!: string;

  @ApiProperty({ example: '3f9c2a1b7d4e' })
  readonly commit!: string;
}

export class HistoryCheckRequestDto {
  @ApiProperty({ example: 'npm run lint' })
  readonly command!: string;

  @ApiProperty({ type: CheckedCorrectionRequestDto, isArray: true })
  readonly results!: readonly CheckedCorrectionRequestDto[];

  @ApiProperty({
    type: CheckedCommitRequestDto,
    isArray: true,
    required: false,
    maxItems: MAX_CHECKED_COMMITS,
    description:
      'The commit the check ran on in each repository whose clone had nothing uncommitted. Spotlight shows the check on a pull request only while one of these is its head.',
  })
  readonly commits?: readonly CheckedCommitRequestDto[];
}
