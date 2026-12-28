import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { ArtifactNotPublishableError } from '@work/domain/exceptions/artifact-not-publishable.error';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import type { ChatScope } from '@work/domain/value-objects/chat-scope.vo';

export interface PublishingPlace {
  readonly startedBy: UserId | null;
  readonly scope: ChatScope;
  // True when an event from outside the team woke the agent, such as a webhook.
  readonly wokenFromOutside: boolean;
}

export const ArtifactPublishing = {
  allowedFor(place: PublishingPlace): AgentId {
    if (place.scope.agent === null) {
      throw new ArtifactNotPublishableError(
        'only an agent of the team can publish',
      );
    }

    if (place.wokenFromOutside) {
      throw new ArtifactNotPublishableError(
        'an event from outside the team started this run',
      );
    }

    return place.scope.agent;
  },

  // The people who read the chat open what is published in it.
  audienceOf({ startedBy, scope }: PublishingPlace): ArtifactAudience {
    return scope.isShared || startedBy === null
      ? ArtifactAudience.team()
      : ArtifactAudience.only(startedBy);
  },
};
