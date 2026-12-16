import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import { ProblemResponseDto } from '@platform/http/dto/problem.response.dto';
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

export class ProblemCeilingRaiseResponseDto {
  @ApiProperty({
    enum: RAISED_CEILINGS,
    enumName: 'RaisedCeiling',
    description: 'The written ceiling the start was refused under',
  })
  readonly ceiling: RaisedCeiling;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'What the refused start needs, rounded up to a whole amount; POST it as `to` to the station’s ceiling-raises to propose it',
  })
  readonly to: MoneyResponseDto;

  constructor(raise: CeilingRaise) {
    this.ceiling = raise.ceiling;
    this.to = new MoneyResponseDto({
      amount: raise.to.amount,
      currency: raise.to.currency,
    });
  }
}

// A start refused under a written ceiling: with the raise Spotlight offers to propose, when it may raise it.
export class CeilingTooLowProblemResponseDto extends ProblemResponseDto {
  @ApiPropertyOptional({
    type: ProblemCeilingRaiseResponseDto,
    description:
      'When a written ceiling refused the start, the config pull request Spotlight offers to open raising it',
  })
  readonly raise?: ProblemCeilingRaiseResponseDto;
}

// A refused start's raise, as its problem offers it.
export const problemRaiseOf = (
  raise: CeilingRaise | null,
): {
  readonly extensions?: { readonly raise: ProblemCeilingRaiseResponseDto };
} =>
  raise
    ? { extensions: { raise: new ProblemCeilingRaiseResponseDto(raise) } }
    : {};

export class CeilingRaiseResponseDto {
  @ApiProperty({
    enum: RAISED_CEILINGS,
    enumName: 'RaisedCeiling',
    description:
      'The ceiling the start was refused or the calibration paused under: the line’s or the station’s search ceiling, the line’s replay_check ceiling, or the line’s monthly_ceiling (search_month)',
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

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why the last config pull request proposed to raise this ceiling could not be opened, in one sentence; null unless that one failed',
  })
  readonly failed: string | null;

  constructor(raise: CeilingRaiseDto) {
    this.ceiling = raise.ceiling;
    this.to = new MoneyResponseDto(raise.to);
    this.proposed =
      raise.proposed &&
      new CeilingRaiseProposedPullRequestResponseDto(raise.proposed.url);
    this.failed = raise.failed;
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
