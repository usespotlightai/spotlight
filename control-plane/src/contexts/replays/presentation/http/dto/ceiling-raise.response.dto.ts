import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import type { ProblemCeilingRaise } from '@platform/http/resources/problem.exception';
import type { CeilingRaiseDto } from '@replays/application/dto/ceiling-raise.dto';
import {
  type CeilingRaise,
  RAISED_CEILINGS,
  type RaisedCeiling,
} from '@replays/domain/value-objects/ceiling-raise.vo';

class CeilingRaiseProposedPullRequestResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Its link on the host; null until the host has opened it',
  })
  readonly url: string | null;

  constructor(url: string | null) {
    this.url = url;
  }
}

// A refused start's raise, as its problem offers it.
export const problemRaiseOf = (
  raise: CeilingRaise | null,
): { readonly raise?: ProblemCeilingRaise } =>
  raise
    ? {
        raise: {
          ceiling: raise.ceiling,
          to: { amount: raise.to.amount, currency: raise.to.currency },
        },
      }
    : {};

export class CeilingRaiseResponseDto {
  @ApiProperty({
    enum: RAISED_CEILINGS,
    enumName: 'RaisedCeiling',
    description:
      'The written ceiling the start was refused under: the line’s or the station’s search ceiling, or the line’s replay_check ceiling',
  })
  readonly ceiling: RaisedCeiling;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'What the refused start’s plan prices, rounded up to a whole amount: the ceiling a config pull request would raise it to',
  })
  readonly to: MoneyResponseDto;

  @ApiProperty({
    type: CeilingRaiseProposedPullRequestResponseDto,
    nullable: true,
    description:
      'The open config pull request raising this ceiling; null while none is open',
  })
  readonly proposed: CeilingRaiseProposedPullRequestResponseDto | null;

  constructor(raise: CeilingRaiseDto) {
    this.ceiling = raise.ceiling;
    this.to = new MoneyResponseDto(raise.to);
    this.proposed =
      raise.proposed &&
      new CeilingRaiseProposedPullRequestResponseDto(raise.proposed.url);
  }
}

export class ProposeCeilingRaiseRequestDto {
  @ApiProperty({
    enum: RAISED_CEILINGS,
    enumName: 'RaisedCeiling',
    description:
      'The written ceiling a start was refused under, as the plan’s or searchability’s raise names it',
  })
  readonly ceiling!: RaisedCeiling;

  @ApiPropertyOptional({
    type: Number,
    example: 32,
    description:
      'The amount a refused replay check’s problem named in its `raise`; left out, Spotlight proposes what the plan or searchability names',
  })
  readonly to?: number;
}

export class CeilingRaiseProposedResponseDto {
  @ApiProperty({
    description:
      'The config pull request Spotlight opens on the line’s repository',
  })
  readonly pullRequestId: string;

  @ApiProperty({ type: CeilingRaiseResponseDto })
  readonly raise: CeilingRaiseResponseDto;

  constructor(pullRequestId: string, raise: CeilingRaiseDto) {
    this.pullRequestId = pullRequestId;
    this.raise = new CeilingRaiseResponseDto(raise);
  }
}
