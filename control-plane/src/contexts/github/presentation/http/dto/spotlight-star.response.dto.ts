import {
  STAR_READS,
  type StarRead,
} from '@github/application/ports/repository-stars.port';
import { ApiProperty } from '@nestjs/swagger';

export class SpotlightStarResponseDto {
  @ApiProperty({
    enum: STAR_READS,
    example: 'not-starred',
    description:
      'Whether your GitHub account stars the Spotlight repository. unknown when you have no linked GitHub account, or GitHub would not say',
  })
  readonly star: StarRead;

  constructor(star: StarRead) {
    this.star = star;
  }
}
