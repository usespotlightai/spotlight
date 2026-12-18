import { ApiProperty } from '@nestjs/swagger';

export class HealthResponseDto {
  @ApiProperty({ example: 'ok', enum: ['ok', 'stuck'] })
  readonly status: 'ok' | 'stuck';

  constructor(stuck = false) {
    this.status = stuck ? 'stuck' : 'ok';
  }
}
