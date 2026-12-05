import { ApiProperty } from '@nestjs/swagger';
import type { ServerForwardDto } from '@work/application/dto/server-forward.dto';

export class ServerForwardResponseDto {
  @ApiProperty({
    example: 'sandbox_01HZX',
    description: 'The sandbox that runs the server',
  })
  readonly sandboxId: string;

  @ApiProperty({
    example: '01HZX8Y2K4',
    description:
      'The forward lease. Open /api/sandboxes/forward?sandbox=&holder=&port= once for each TCP connection.',
  })
  readonly holder: string;

  @ApiProperty({ example: 5173, description: 'The port of the server' })
  readonly port: number;

  constructor(forward: ServerForwardDto) {
    this.sandboxId = forward.sandboxId;
    this.holder = forward.holder;
    this.port = forward.port;
  }
}
