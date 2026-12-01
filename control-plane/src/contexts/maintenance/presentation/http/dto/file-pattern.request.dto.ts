import { ApiProperty } from '@nestjs/swagger';

export class FilePatternRequestDto {
  @ApiProperty({
    type: String,
    required: false,
    example: 'Fix the migration tests that time out under load',
    description:
      'The title of the maintenance task, when a person changed it. Without it, the task takes the title Spotlight wrote',
  })
  readonly title?: string;

  @ApiProperty({
    type: String,
    required: false,
    description:
      'The description of the maintenance task, in Markdown, when a person changed it. Without it, the task takes the brief Spotlight wrote',
  })
  readonly description?: string;

  @ApiProperty({
    type: String,
    required: false,
    example: 'station_build',
    description:
      'The work station of the line to file the maintenance task at. Without it, the task goes to the maintenance station of the line',
  })
  readonly stationId?: string;
}
