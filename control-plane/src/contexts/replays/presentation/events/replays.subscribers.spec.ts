import type { WakeUnneededJudgings } from '@replays/application/services/wake-unneeded-judgings.service';
import { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import {
  type ReplaysReactions,
  replaysSubscribers,
} from '@replays/presentation/events/replays.subscribers';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');

describe('replaysSubscribers', () => {
  it('commits the stop of each superseded replay on its own, outside the delivery transaction', () => {
    const stopping = replaysSubscribers(partial<ReplaysReactions>({})).find(
      (each) => each.name === 'replays.stop-superseded-checks',
    );

    expect(stopping?.callsOut).toBe(true);
  });

  it('starts each check’s replay held for the team’s judge on its own, never one check while it holds another', () => {
    const starting = replaysSubscribers(partial<ReplaysReactions>({})).find(
      (each) =>
        each.name === 'replays.start-check-replays-held-for-the-team-judge',
    );

    expect(starting?.callsOut).toBe(true);
  });

  it('looks again at the judgings of a search when it ended or its gate settled, and of a replay when it stopped', async () => {
    const looked: string[] = [];
    const subscribers = replaysSubscribers(
      partial<ReplaysReactions>({
        wakingUnneededJudgings: partial<WakeUnneededJudgings>({
          ofSearch: async (id) => {
            looked.push(`search ${id.value}`);
          },
          ofReplay: async (id) => {
            looked.push(`replay ${id.value}`);
          },
        }),
      }),
    ).filter((each) => each.name.startsWith('replays.wake-judgings-of-'));

    for (const event of [
      new SearchEnded(
        SearchId.of('search_ended'),
        WORKSPACE,
        'stopped',
        'requested',
        null,
        [],
      ),
      new SearchGateSettled(SearchId.of('search_settled'), WORKSPACE),
      new ReplayStopped(ReplayId.of('replay_stopped'), WORKSPACE, TEAM, []),
    ]) {
      for (const each of subscribers) {
        if (each.kinds.includes(event.kind)) {
          await each.handle(event, anOutboxRecord());
        }
      }
    }

    expect(looked).toEqual([
      'search search_ended',
      'search search_settled',
      'replay replay_stopped',
    ]);
  });
});
