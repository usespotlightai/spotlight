import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { IntegrationName } from '@work/domain/value-objects/integration-name.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

const PERSON = 'person';

const INTEGRATION = 'integration:';

const MAINTENANCE = 'spotlight:maintenance';

const AGENT = 'agent:';

const AGENT_ON_ITS_OWN = 'agent-on-its-own:';

export const TASK_ORIGIN_KINDS = [
  'person',
  'integration',
  'maintenance',
  'agent',
] as const;

export type TaskOriginKind = (typeof TASK_ORIGIN_KINDS)[number];

type Origin =
  | { readonly kind: 'person' }
  | { readonly kind: 'maintenance' }
  | {
      readonly kind: 'agent';
      readonly agent: SpeakingAgent;
      readonly onItsOwn: boolean;
    }
  | { readonly kind: 'integration'; readonly integration: IntegrationName };

export class TaskOrigin {
  private constructor(private readonly origin: Origin) {}

  static person(): TaskOrigin {
    return new TaskOrigin({ kind: 'person' });
  }

  static maintenance(): TaskOrigin {
    return new TaskOrigin({ kind: 'maintenance' });
  }

  static agent(agent: SpeakingAgent, onItsOwn: boolean): TaskOrigin {
    return new TaskOrigin({ kind: 'agent', agent, onItsOwn });
  }

  // What the stored origin of each task starts with that the agent started and nobody asked for.
  static ownedBy(agent: AgentId): string {
    return `${AGENT_ON_ITS_OWN}${agent.value}:`;
  }

  // What the stored origin of each task starts with that an agent started.
  static readonly ofAgents: readonly string[] = [AGENT, AGENT_ON_ITS_OWN];

  static receivedFrom(happening: Happening): TaskOrigin {
    return new TaskOrigin({
      kind: 'integration',
      integration: IntegrationName.ofHappening(happening),
    });
  }

  static decode(encoded: string): TaskOrigin {
    if (encoded === PERSON) {
      return TaskOrigin.person();
    }

    if (encoded === MAINTENANCE) {
      return TaskOrigin.maintenance();
    }

    for (const prefix of [AGENT, AGENT_ON_ITS_OWN]) {
      if (encoded.startsWith(prefix)) {
        const [id = '', ...name] = encoded.slice(prefix.length).split(':');

        return TaskOrigin.agent(
          SpeakingAgent.of({ id, name: name.join(':') }),
          prefix === AGENT_ON_ITS_OWN,
        );
      }
    }

    if (!encoded.startsWith(INTEGRATION)) {
      throw new InconsistentStateError(
        'task origin',
        `is neither a person, maintenance, an agent nor an integration: "${encoded}"`,
      );
    }

    return new TaskOrigin({
      kind: 'integration',
      integration: IntegrationName.of(encoded.slice(INTEGRATION.length)),
    });
  }

  get encoded(): string {
    switch (this.origin.kind) {
      case 'agent':
        return `${this.origin.onItsOwn ? AGENT_ON_ITS_OWN : AGENT}${this.origin.agent.id.value}:${this.origin.agent.name}`;
      case 'integration':
        return `${INTEGRATION}${this.origin.integration.value}`;
      case 'maintenance':
        return MAINTENANCE;
      case 'person':
        return PERSON;
    }
  }

  get kind(): TaskOriginKind {
    return this.origin.kind;
  }

  get agent(): SpeakingAgent | null {
    return this.origin.kind === 'agent' ? this.origin.agent : null;
  }

  // Nobody asked for it.
  get isAgentsOwn(): boolean {
    return this.origin.kind === 'agent' && this.origin.onItsOwn;
  }

  get integration(): IntegrationName | null {
    return this.origin.kind === 'integration' ? this.origin.integration : null;
  }

  equals(other: TaskOrigin): boolean {
    return this.encoded === other.encoded;
  }
}
