import { ceilingRaiseView } from '@replays/application/queries/views/replay-views';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { NOW, STATION } from '@replays/domain/replays.fake-spec';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const RAISE = present(
  CeilingRaise.of({
    ceiling: 'replay_check',
    onStation: false,
    written: Money.of(4, 'USD'),
    needed: Money.of(5.5, 'USD'),
  }),
);

const proposed = (id: string) =>
  ConfigPullRequest.proposeCeiling({
    id: ConfigPullRequestId.of(id),
    raise: RAISE,
    station: STATION,
    stationKey: 'build',
    lineKey: 'delivery',
    source: { repository: Repository.of('acme/infra'), path: 'teams/core.tf' },
    at: NOW,
    by: ChangeActor.spotlight(STATION.workspaceId),
  });

const failed = (id: string) =>
  proposed(id).failed(
    ConfigPullRequestReason.of({
      code: 'repository-unreachable',
      message:
        'Workspace is not connected to GitHub. Please connect it to access repositories.',
    }),
    NOW,
  );

describe('the raise a refused start offers', () => {
  it('says in one sentence why the last pull request raising it could not be opened', () => {
    expect(ceilingRaiseView(RAISE, [failed('pr_1')])).toMatchObject({
      proposed: null,
      failed:
        'Spotlight could not open the pull request: workspace is not connected to GitHub.',
    });
  });

  it('says only that it could not open the pull request when the reason is a raw error', () => {
    const raw = proposed('pr_1').failed(
      ConfigPullRequestReason.of({
        code: 'github-error',
        message: "Cannot read properties of undefined (reading 'sha')",
      }),
      NOW,
    );

    expect(ceilingRaiseView(RAISE, [raw])).toMatchObject({
      proposed: null,
      failed: 'Spotlight could not open the pull request.',
    });
  });

  it('shows the open pull request instead of an earlier failure', () => {
    expect(
      ceilingRaiseView(RAISE, [failed('pr_1'), proposed('pr_2')]),
    ).toMatchObject({ proposed: { url: null }, failed: null });
  });

  it('says nothing failed while none was proposed', () => {
    expect(ceilingRaiseView(RAISE, [])).toMatchObject({
      proposed: null,
      failed: null,
    });
  });
});
