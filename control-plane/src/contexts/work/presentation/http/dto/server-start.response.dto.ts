import { ApiProperty } from '@nestjs/swagger';
import {
  SERVER_START_OUTCOMES,
  type ServerStartOutcome,
} from '@work/application/dto/server-start.dto';

export class ServerStartResponseDto {
  @ApiProperty({
    enum: SERVER_START_OUTCOMES,
    example: 'started',
    description:
      'started when the sandbox ran the server’s command again; running when it already listened; opening when the task’s sandbox is still opening, so ask again in a few seconds',
  })
  readonly outcome: ServerStartOutcome;

  constructor(outcome: ServerStartOutcome) {
    this.outcome = outcome;
  }
}
