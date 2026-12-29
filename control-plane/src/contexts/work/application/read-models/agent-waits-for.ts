import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { AgentWaitsForDto } from '@work/application/dto/agent-presence.dto';
import type { AgentAsk } from '@work/application/ports/agent-presence-reader.port';

// Whoever reads it comes first, then a person by name, then the whole team.
export const agentWaitsFor = (
  asks: readonly AgentAsk[],
  viewer: UserId,
): AgentWaitsForDto | null => {
  if (asks.some((each) => each.of?.equals(viewer))) {
    return { kind: 'you', name: null };
  }

  const person = asks.find((each) => each.of !== null && each.name !== null);

  if (person) {
    return { kind: 'person', name: person.name };
  }

  return asks.length > 0 ? { kind: 'team', name: null } : null;
};
