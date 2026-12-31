import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ADA, BEA } from '@work/domain/aggregates/artifact.fake-spec';
import { ArtifactNotPublishableError } from '@work/domain/exceptions/artifact-not-publishable.error';
import { ArtifactAccess } from '@work/domain/services/artifact-access';
import { ArtifactPublishing } from '@work/domain/services/artifact-publishing';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import type { UnattendedLimit } from '@work/domain/value-objects/unattended-limit';
import { describe, expect, it } from 'vitest';

const AGENT = AgentId.of('agent_1');
const standing = (memberOfTeam: boolean) =>
  TeamStanding.of({ seesTeam: true, actsOnTeam: true, memberOfTeam });

describe('ArtifactAccess', () => {
  it('opens a private artifact to its person only', () => {
    const audience = ArtifactAudience.only(ADA);

    expect(ArtifactAccess.opensTo(audience, ADA, standing(true))).toBe(true);
    expect(ArtifactAccess.opensTo(audience, BEA, standing(true))).toBe(false);
  });

  it('closes a private artifact to a person who no longer sees the team', () => {
    expect(
      ArtifactAccess.opensTo(
        ArtifactAudience.only(ADA),
        ADA,
        TeamStanding.outside(),
      ),
    ).toBe(false);
  });

  it('opens a team artifact to members, and not to an admin who is not on the team', () => {
    const audience = ArtifactAudience.team();

    expect(ArtifactAccess.opensTo(audience, BEA, standing(true))).toBe(true);
    expect(ArtifactAccess.opensTo(audience, BEA, standing(false))).toBe(false);
  });
});

describe('ArtifactAccess of the agent', () => {
  const ALL = [
    ArtifactAudience.team(),
    ArtifactAudience.only(ADA),
    ArtifactAudience.only(BEA),
  ];

  it.each([
    ['the main chat', ChatScope.main(AGENT), [true, false, false]],
    ['the private chat of Ada', ChatScope.private(AGENT), [true, true, false]],
    [
      'a thread that Ada started',
      ChatScope.thread(AGENT, MessagePosition.of(1)),
      [true, false, false],
    ],
    [
      'a thread that Ada started in the team',
      ChatScope.threadInTeam(AGENT),
      [true, false, false],
    ],
    [
      'a thread of another service',
      ChatScope.thread(AGENT),
      [false, false, false],
    ],
  ])('uses in %s what all its readers can open', (_in, scope, usable) => {
    expect(
      ALL.map((each) =>
        ArtifactAccess.usableIn(
          { audience: each, chatId: ChatId.of('chat_main') },
          { id: ChatId.of('chat_1'), startedBy: ADA, scope },
        ),
      ),
    ).toEqual(usable);
  });

  it('uses in a thread of another service what it published there', () => {
    const id = ChatId.of('chat_1');

    expect(
      ArtifactAccess.usableIn(
        { audience: ArtifactAudience.team(), chatId: id },
        { id, startedBy: null, scope: ChatScope.thread(AGENT) },
      ),
    ).toBe(true);
  });
});

describe('ArtifactPublishing', () => {
  const place = (scope: ChatScope, limit: UnattendedLimit | null = null) => ({
    startedBy: scope.isShared ? null : ADA,
    scope,
    limit,
  });

  it('allows the agent of the chat', () => {
    expect(ArtifactPublishing.allowedFor(place(ChatScope.main(AGENT)))).toBe(
      AGENT,
    );
  });

  it('refuses a chat without an agent, and a run that may only read and propose', () => {
    expect(() =>
      ArtifactPublishing.allowedFor(
        place(ChatScope.rehydrate('private', null)),
      ),
    ).toThrow(ArtifactNotPublishableError);

    for (const limit of ['woken-from-outside', 'only-looks-back'] as const) {
      expect(() =>
        ArtifactPublishing.allowedFor(place(ChatScope.main(AGENT), limit)),
      ).toThrow(ArtifactNotPublishableError);
    }
  });

  it('takes the readers of the chat as the audience', () => {
    expect(
      ArtifactPublishing.audienceOf(place(ChatScope.main(AGENT))).isTeam,
    ).toBe(true);
    expect(
      ArtifactPublishing.audienceOf(place(ChatScope.private(AGENT))).person,
    ).toBe(ADA);
  });
});
