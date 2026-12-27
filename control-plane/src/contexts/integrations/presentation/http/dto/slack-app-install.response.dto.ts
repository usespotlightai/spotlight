import { ApiProperty } from '@nestjs/swagger';

export class SlackAppInstallResponseDto {
  @ApiProperty({ description: 'Whether the agent is in Slack now' })
  readonly installed: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Where to send the person to install it. Null when an admin of Slack has to say yes first',
  })
  readonly url: string | null;

  constructor(installed: boolean, url: string | null) {
    this.installed = installed;
    this.url = url;
  }
}
