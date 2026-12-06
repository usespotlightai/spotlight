import {
  LOCAL_SKILLS,
  type LocalSkillsPort,
} from '@configuration/application/ports/local-skills.port';
import type { SkillFile } from '@configuration/application/ports/skill-folders.port';
import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';

@ApiExcludeController()
@Controller()
export class LocalSkillController {
  constructor(@Inject(LOCAL_SKILLS) private readonly skills: LocalSkillsPort) {}

  @Get('local-skills/:name')
  @AllowAnonymous()
  files(@Param('name') name: string): { files: readonly SkillFile[] } {
    const files = this.skills.named(name);

    if (!files) {
      throw new NotFoundException(`No skill named ${name}`);
    }

    return { files };
  }
}
