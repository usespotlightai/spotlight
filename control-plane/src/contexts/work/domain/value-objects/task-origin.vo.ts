import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { IntegrationName } from '@work/domain/value-objects/integration-name.vo';

const PERSON = 'person';

const INTEGRATION = 'integration:';

const MAINTENANCE = 'spotlight:maintenance';

// A maintenance task is done when `spotlight maintenance check` says the new check catches the corrections.
const MAINTENANCE_CHECK = 'maintenance check';

export const TASK_ORIGIN_KINDS = [
  'person',
  'integration',
  'maintenance',
] as const;

export type TaskOriginKind = (typeof TASK_ORIGIN_KINDS)[number];

type Origin =
  | { readonly kind: 'person' }
  | { readonly kind: 'maintenance' }
  | { readonly kind: 'integration'; readonly integration: IntegrationName };

export class TaskOrigin {
  private constructor(private readonly origin: Origin) {}

  static person(): TaskOrigin {
    return new TaskOrigin({ kind: 'person' });
  }

  static maintenance(): TaskOrigin {
    return new TaskOrigin({ kind: 'maintenance' });
  }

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

    if (!encoded.startsWith(INTEGRATION)) {
      throw new InconsistentStateError(
        'task origin',
        `is neither a person, maintenance nor an integration: "${encoded}"`,
      );
    }

    return new TaskOrigin({
      kind: 'integration',
      integration: IntegrationName.of(encoded.slice(INTEGRATION.length)),
    });
  }

  get encoded(): string {
    switch (this.origin.kind) {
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

  /** The agent commands that a task of this origin is briefed to run, which the runner's CLI must have. */
  get agentCommands(): readonly string[] {
    return this.origin.kind === 'maintenance' ? [MAINTENANCE_CHECK] : [];
  }

  get integration(): IntegrationName | null {
    return this.origin.kind === 'integration' ? this.origin.integration : null;
  }

  equals(other: TaskOrigin): boolean {
    return this.encoded === other.encoded;
  }
}
