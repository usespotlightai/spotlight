import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { ChatAccess } from '@work/domain/services/chat-access';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { describe, expect, it } from 'vitest';

const ADA = UserId.of('user_1');
const BEA = UserId.of('user_2');
const JUNO = AgentId.of('agent_1');
const SEES = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: false,
  memberOfTeam: false,
});
const ADMIN = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: false,
});
const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});
const OUTSIDE = TeamStanding.of({
  seesTeam: false,
  actsOnTeam: false,
  memberOfTeam: false,
});

describe('ChatAccess', () => {
  it.each([
    [
      'from before every chat had an agent',
      ChatScope.rehydrate('private', null),
    ],
    ['with an agent', ChatScope.private(JUNO)],
  ])('opens a private chat %s only to who started it', (_, scope) => {
    const chat = { startedBy: ADA, scope };

    expect(ChatAccess.opensTo(chat, ADA, SEES)).toBe(true);
    expect(ChatAccess.opensTo(chat, BEA, MEMBER)).toBe(false);
  });

  it('keeps a chat closed to its starter once they no longer see its team', () => {
    expect(
      ChatAccess.opensTo(
        { startedBy: ADA, scope: ChatScope.private(AgentId.of('agent_juno')) },
        ADA,
        OUTSIDE,
      ),
    ).toBe(false);
  });

  it.each([
    ['main chat', ChatScope.main(JUNO), null],
    ['thread', ChatScope.thread(JUNO), ADA],
  ])(
    'opens the %s of an agent to its team, not to an admin who is not on it',
    (_, scope, startedBy) => {
      const chat = { startedBy, scope };

      expect(ChatAccess.opensTo(chat, BEA, MEMBER)).toBe(true);
      expect(ChatAccess.opensTo(chat, ADA, ADMIN)).toBe(false);
      expect(ChatAccess.opensTo(chat, ADA, SEES)).toBe(false);
    },
  );
});
