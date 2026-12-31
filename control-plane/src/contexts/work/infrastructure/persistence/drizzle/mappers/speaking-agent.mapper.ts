import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

export const speakingAgentOf = (
  id: string | null,
  name: string | null,
): SpeakingAgent | null =>
  nonEmpty(id) ? SpeakingAgent.of({ id, name: name ?? '' }) : null;
