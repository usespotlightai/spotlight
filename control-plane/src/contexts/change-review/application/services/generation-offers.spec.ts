import type { ChangeStackDto } from '@change-review/application/dto/change-stack.dto';
import { withGenerationOffers } from '@change-review/application/services/generation-offers';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const VIEWER = { teamId: 'team_1', viewerId: 'user_1' };

const stacks = [
  partial<ChangeStackDto>({ id: 'failed', canGenerateAgain: true }),
  partial<ChangeStackDto>({ id: 'ready', canGenerateAgain: false }),
];

const offeredTo = async (
  actsOnTeam: boolean,
  shown: readonly ChangeStackDto[] = stacks,
) => {
  const asked = vi.fn(async () => actsOnTeam);
  const offers = await withGenerationOffers(
    shown,
    { actsOnTeam: asked },
    VIEWER,
  );

  return { offers: offers.map((each) => each.canGenerateAgain), asked };
};

describe('withGenerationOffers', () => {
  it('offers it to who may act on the team, and not to who may only read', async () => {
    const member = await offeredTo(true);

    expect(member.offers).toEqual([true, false]);
    expect(member.asked).toHaveBeenCalledWith('team_1', 'user_1');
    expect((await offeredTo(false)).offers).toEqual([false, false]);
  });

  it('does not ask who reads when no stack can be generated again', async () => {
    const { asked } = await offeredTo(true, stacks.slice(1));

    expect(asked).not.toHaveBeenCalled();
  });
});
