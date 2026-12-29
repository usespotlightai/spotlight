import {
  Body,
  Controller,
  HttpStatus,
  Param,
  Post,
  UseFilters,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentMachine } from '@platform/http/decorators/current-machine.decorator';
import { MachineOnly } from '@platform/http/decorators/machine-only.decorator';
import { ProblemResponseDto } from '@platform/http/dto/problem.response.dto';
import { ApiProblemResponse } from '@platform/http/resources/conventional-api';
import { ProblemException } from '@platform/http/resources/problem.exception';
import { ProblemFilter } from '@platform/http/resources/problem.filter';
import { ProposeSearchCandidateCommand } from '@replays/application/commands/propose-search-candidate.command';
import type { SearchCandidateProposed } from '@replays/application/dto/replay-outcomes.dto';
import { fieldsOf } from '@replays/presentation/http/controllers/requests';
import {
  ProposeSearchCandidateRequestDto,
  SearchCandidateProposedResponseDto,
} from '@replays/presentation/http/dto/searches.response.dto';

const CANDIDATE = 'search candidate';

@ApiTags('runners')
@ApiUnauthorizedResponse({
  description: 'Missing, no longer valid or wrong runner token',
})
@ApiParam({ name: 'runId', type: String })
@ApiExtraModels(ProblemResponseDto)
@UseFilters(ProblemFilter)
@MachineOnly()
@Controller('runs/:runId/search-candidates')
export class RunnerSearchCandidatesController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post()
  @ApiOperation({
    operationId: 'proposeSearchCandidate',
    summary:
      'Propose a candidate from inside a search’s agent run; Spotlight replays it on the search’s searched tasks',
    description:
      'Proposing the same name again from the same run answers with the candidate it proposed. A rejected proposal does not count as one of the iteration’s candidates, but the run may only try so often.',
  })
  @ApiBody({ type: ProposeSearchCandidateRequestDto })
  @ApiCreatedResponse({ type: SearchCandidateProposedResponseDto })
  @ApiProblemResponse(
    HttpStatus.NOT_FOUND,
    'This run is no longer the active run of the search, or it is not a search run that this runner leases',
  )
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'The iteration proposed all the candidates it may, or tried too often, or another iteration uses the name already',
  )
  @ApiProblemResponse(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'A name that is no slug, no hypothesis, or a station block the line rejects or that changes what a search may not, or, in a search that nobody asked for, a change that Spotlight can’t write into the station’s config file; errors name each problem’s path',
  )
  async propose(
    @Param('runId') runId: string,
    @Body() body: unknown,
    @CurrentMachine() runnerId: string,
  ): Promise<SearchCandidateProposedResponseDto> {
    const { name, hypothesis, station } = fieldsOf(body);
    const proposed = await this.commandBus.execute<
      ProposeSearchCandidateCommand,
      SearchCandidateProposed
    >(
      new ProposeSearchCandidateCommand(
        runId,
        runnerId,
        name,
        hypothesis,
        station,
      ),
    );

    if (proposed.outcome === 'invalid') {
      throw ProblemException.invalid(CANDIDATE, proposed.problems);
    }

    return new SearchCandidateProposedResponseDto(proposed);
  }
}
