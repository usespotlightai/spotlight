import type { StarSpotlightCommand } from '@github/application/commands/star-spotlight.command';
import type {
  RepositoryStarsPort,
  StarRead,
} from '@github/application/ports/repository-stars.port';
import { SPOTLIGHT_REPOSITORY } from '@github/application/services/spotlight-repository';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class StarSpotlightHandler implements CommandHandlerPort<
  StarSpotlightCommand,
  StarRead
> {
  constructor(private readonly stars: RepositoryStarsPort) {}

  execute(command: StarSpotlightCommand): Promise<StarRead> {
    return this.stars.star(UserId.of(command.viewerId), SPOTLIGHT_REPOSITORY);
  }
}
