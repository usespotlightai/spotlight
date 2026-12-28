import { AgentAlreadyExistsError } from '@agents/domain/exceptions/agent-already-exists.error';
import { TeamAgentsFullError } from '@agents/domain/exceptions/team-agents-full.error';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import type { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';

const MOST_AGENTS = 10;

interface Teammate {
  readonly key: AgentKey;
  readonly look: AgentLook;
  readonly harness: HarnessId | null;
}

/** The agents a team has, oldest first, when another one joins. */
export class AgentRoster {
  private constructor(private readonly teammates: readonly Teammate[]) {}

  static of(teammates: readonly Teammate[]): AgentRoster {
    return new AgentRoster([...teammates]);
  }

  assertRoomFor(key: AgentKey): void {
    if (this.teammates.some((each) => each.key.equals(key))) {
      throw new AgentAlreadyExistsError(key.value);
    }

    if (this.teammates.length >= MOST_AGENTS) {
      throw new TeamAgentsFullError(MOST_AGENTS);
    }
  }

  freeKey(name: AgentName): AgentKey {
    return AgentKey.from(
      name,
      this.teammates.map((each) => each.key),
    );
  }

  freeLook(): AgentLook {
    return AgentLook.unlike(this.teammates.map((each) => each.look));
  }

  /** The harness of an agent that nobody chose one for: that of the oldest agent, else the first one the team can use. */
  harnessFrom(usable: readonly HarnessId[]): HarnessId | null {
    return firstOf(this.teammates)?.harness ?? firstOf(usable) ?? null;
  }
}
