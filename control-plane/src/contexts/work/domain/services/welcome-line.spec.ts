import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { welcomeLineOf } from '@work/domain/services/welcome-line';
import {
  deliveryLineOf,
  reviewLineOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { LineMap } from '@work/domain/value-objects/line-map.vo';
import { describe, expect, it } from 'vitest';

const of = (key: string) => ({
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  newId: () => key,
  key,
});

const REVIEW = reviewLineOf(of('review'));

// A person's line under the key of the built-in one, without its role.
const roleless = (): LineMap => {
  const { id, workspaceId, teamId, key, name, stations, placement } =
    deliveryLineOf(of('delivery'));

  return LineMap.of({
    id,
    workspaceId,
    teamId,
    key,
    name,
    stations,
    placement,
    hasBuiltInDeliveryKey: true,
  });
};

describe('welcomeLineOf', () => {
  it('is the delivery line, whatever its key', () => {
    const shipping = deliveryLineOf(of('shipping'));

    expect(welcomeLineOf([REVIEW, roleless(), shipping])).toBe(shipping);
  });

  it('is the line with the built-in key where none has the role', () => {
    const line = roleless();

    expect(welcomeLineOf([REVIEW, line])).toBe(line);
  });

  it('is no other line', () => {
    expect(welcomeLineOf([REVIEW])).toBeNull();
  });
});
