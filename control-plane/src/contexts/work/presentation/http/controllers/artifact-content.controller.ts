import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import type { ArtifactContentDto } from '@work/application/dto/artifact.dto';
import { OpenArtifactContentQuery } from '@work/application/queries/artifact.queries';
import { artifactContentHeaders } from '@work/presentation/http/artifact-content-response';

export const ARTIFACT_CONTENT_PATH = 'artifact-content';

interface Answer {
  set(headers: Readonly<Record<string, string>>): unknown;
}

// A sandboxed frame sends no session. The signed token says who opens what.
@ApiTags('artifacts')
@AllowAnonymous()
@InAudience('web')
@Controller(ARTIFACT_CONTENT_PATH)
export class ArtifactContentController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get(':token')
  @ApiOperation({
    operationId: 'openArtifactContent',
    summary: 'The content of one version, isolated from Spotlight',
  })
  @ApiOkResponse({ description: 'The file, byte for byte' })
  @ApiNotFoundResponse({
    description: 'The address expired, or its person cannot open it anymore',
  })
  async open(
    @Param('token') token: string,
    @Res({ passthrough: true }) response: Answer,
  ): Promise<StreamableFile> {
    const content = await this.queryBus.execute<
      OpenArtifactContentQuery,
      ArtifactContentDto | null
    >(new OpenArtifactContentQuery(token));

    if (!content) {
      throw new NotFoundException();
    }

    response.set(artifactContentHeaders(content));

    return new StreamableFile(content.bytes);
  }
}
