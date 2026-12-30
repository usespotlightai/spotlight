import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { ArtifactNotPublishableError } from '@work/domain/exceptions/artifact-not-publishable.error';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import type { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import type { UnattendedLimit } from '@work/domain/value-objects/unattended-limit';

const WHY_NOT: Record<UnattendedLimit, string> = {
  'woken-from-outside': 'this run follows text from outside the team',
  'only-answers': 'text from outside the team led to this task',
  'only-looks-back': 'nobody asked for this run',
};

export interface PublishingPlace {
  readonly startedBy: UserId | null;
  readonly scope: ChatScope;
  // Why the run may only read and propose. Null when it may do more.
  readonly limit: UnattendedLimit | null;
}

export const ArtifactPublishing = {
  allowedFor(place: PublishingPlace): AgentId {
    if (place.scope.agent === null) {
      throw new ArtifactNotPublishableError(
        'only an agent of the team can publish',
      );
    }

    if (place.limit) {
      throw new ArtifactNotPublishableError(WHY_NOT[place.limit]);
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
