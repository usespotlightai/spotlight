import type { ChangeStackDto } from '@change-review/application/dto/change-stack.dto';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';

/** Offers to generate failed stacks again only to a person who may act on the team, not to one who may only read. */
export const withGenerationOffers = async (
  stacks: readonly ChangeStackDto[],
  access: Pick<TeamWorkAccess, 'actsOnTeam'>,
  viewer: { readonly teamId: string; readonly viewerId: string },
): Promise<ChangeStackDto[]> => {
  if (
    !stacks.some((each) => each.canGenerateAgain) ||
    (await access.actsOnTeam(viewer.teamId, viewer.viewerId))
  ) {
    return [...stacks];
  }

  return stacks.map((each) => ({ ...each, canGenerateAgain: false }));
};
