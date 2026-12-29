import { HookCreated } from '@integrations/domain/events/hook-created.event';
import { HookDeleted } from '@integrations/domain/events/hook-deleted.event';
import { HookUpdated } from '@integrations/domain/events/hook-updated.event';
import { HookDefinitionVersionConflictError } from '@integrations/domain/exceptions/hook-definition-version-conflict.error';
import { InvalidHookError } from '@integrations/domain/exceptions/invalid-hook.error';
import {
  type HookAllowances,
  providesTool,
} from '@integrations/domain/services/hook-allowances';
import type { HookRefusal } from '@integrations/domain/services/hook-refusals';
import type { DefinitionDocument } from '@integrations/domain/value-objects/definition-document.vo';
import type { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import type { HookEvent } from '@integrations/domain/value-objects/hook-event.vo';
import type { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import type { Hook } from '@integrations/domain/value-objects/hook.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import type { SigningSecret } from '@shared-kernel/domain/value-objects/signing-secret.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface VersionedSigningSecret {
  readonly secret: SigningSecret;
  readonly version: number;
}

export interface SigningVersion {
  readonly version: number;
}

interface Props {
  readonly id: HookDefinitionId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly key: HookKey;
  readonly event: HookEvent;
  readonly document: DefinitionDocument;
  readonly tools: readonly ToolName[];
  readonly blocks: boolean;
  readonly signing: SigningVersion | null;
  readonly version: number;
}

interface State extends Props {
  readonly deleted: boolean;
}

interface Signing {
  readonly signing: SigningVersion | null;
  readonly supplied: SigningSecret | null;
}

export interface Compiled {
  readonly hook: Hook;
  readonly document: DefinitionDocument;
  readonly refusedOnSaving: readonly HookRefusal[];
}

export type SigningSecretChange =
  | { readonly kind: 'supplied'; readonly versioned: VersionedSigningSecret }
  | { readonly kind: 'unchanged'; readonly version: number }
  | { readonly kind: 'none' };

const guardSavable = ({ refusedOnSaving }: Compiled): void => {
  const refusal = firstOf(refusedOnSaving);

  if (refusal) {
    throw new InvalidHookError(refusal.at, refusal.reason);
  }
};

const guardAllowed = (hook: Hook, allowances: HookAllowances): void => {
  const missing = hook.match.tools.filter(
    (tool) => !providesTool(allowances, tool),
  );

  if (missing.length > 0) {
    throw new InvalidHookError(
      FieldPath.of(['match', 'tools']),
      `names tools no team integration offers: ${missing.map((tool) => tool.value).join(', ')}`,
    );
  }

  hook.steps.forEach((step, index) => {
    if (step.kind === 'call' && !providesTool(allowances, step.tool)) {
      throw new InvalidHookError(
        FieldPath.of(['steps', index, 'call']),
        `names tool ${step.tool.value}, which no team integration offers`,
      );
    }

    if (
      step.kind === 'request' &&
      !step.fromNetwork &&
      step.url &&
      !allowances.allowsHost(step.url.hostname)
    ) {
      throw new InvalidHookError(
        FieldPath.of(['steps', index, 'request', 'url']),
        `sends to ${step.url.hostname}, which is not an allowed outbound host`,
      );
    }
  });

  if (hook.signing === 'oidc' && !allowances.signsTokens) {
    throw new InvalidHookError(
      FieldPath.of(['signing', 'oidc']),
      'needs a signing key to sign OIDC tokens. This deployment has none',
    );
  }
};

const NOT_SIGNED: Signing = { signing: null, supplied: null };

const signingFor = (
  hook: Hook,
  change: SigningSecretChange,
  stored: SigningVersion | null,
): Signing => {
  if (hook.signing !== 'hmac') {
    return NOT_SIGNED;
  }

  if (change.kind === 'supplied') {
    return stored && change.versioned.version === stored.version
      ? { signing: stored, supplied: null }
      : {
          signing: { version: change.versioned.version },
          supplied: change.versioned.secret,
        };
  }

  if (stored && (change.kind === 'none' || change.version === stored.version)) {
    return { signing: stored, supplied: null };
  }

  if (stored) {
    throw new InvalidHookError(
      FieldPath.of(['signing', 'secret']),
      `is required when secretVersion changes from ${stored.version}`,
    );
  }

  throw new InvalidHookError(
    FieldPath.of(['signing', 'secret']),
    'is required for HMAC signing',
  );
};

export class HookDefinition extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly uncommittedSigningSecret: SigningSecret | null = null,
  ) {
    super();
  }

  static create(
    input: Compiled & {
      id: HookDefinitionId;
      workspaceId: WorkspaceId;
      teamId: TeamId;
      secret: SigningSecretChange;
      allowances: HookAllowances;
      by: ChangeActor;
    },
  ): HookDefinition {
    guardSavable(input);
    guardAllowed(input.hook, input.allowances);

    const { signing, supplied } = signingFor(input.hook, input.secret, null);
    const created = new HookDefinition(
      {
        id: input.id,
        workspaceId: input.workspaceId,
        teamId: input.teamId,
        key: input.hook.key,
        event: input.hook.event,
        document: input.document,
        tools: input.hook.tools,
        blocks: input.hook.blocks,
        signing,
        version: 0,
        deleted: false,
      },
      supplied,
    );

    created.record(
      new HookCreated(
        created.id,
        created.teamId,
        created.key,
        ConfigurationChange.created(created.whatChanged, input.by),
      ),
    );

    return created;
  }

  static rehydrate(input: Props): HookDefinition {
    if (input.version < 1) {
      throw new InconsistentStateError(
        'hook definition',
        'was stored without a version',
      );
    }

    return new HookDefinition({ ...input, deleted: false });
  }

  assertVersion(version: number): void {
    if (version !== this.version) {
      throw new HookDefinitionVersionConflictError(this.key.value);
    }
  }

  update(
    compiled: Compiled,
    secret: SigningSecretChange,
    allowances: HookAllowances,
    by: ChangeActor,
  ): HookDefinition {
    this.guardLive();

    if (!compiled.hook.key.equals(this.key)) {
      const because = `cannot change its key to ${compiled.hook.key.value}`;

      throw new ImmutableFieldError(
        'key',
        because,
        `Hook ${this.key.value} ${because}.`,
      );
    }

    guardSavable(compiled);
    guardAllowed(compiled.hook, allowances);

    const { signing, supplied } = signingFor(
      compiled.hook,
      secret,
      this.signing,
    );
    const updated = this.with(
      {
        event: compiled.hook.event,
        document: compiled.document,
        tools: compiled.hook.tools,
        blocks: compiled.hook.blocks,
        signing,
      },
      supplied,
    );

    updated.record(
      new HookUpdated(
        this.id,
        this.teamId,
        this.key,
        ConfigurationChange.updated(this.whatChanged, by),
      ),
    );

    return updated;
  }

  delete(by: ChangeActor): HookDefinition {
    this.guardLive();

    const deleted = this.with({ deleted: true });

    deleted.record(this.deletedBy(by));

    return deleted;
  }

  get id(): HookDefinitionId {
    return this.state.id;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get key(): HookKey {
    return this.state.key;
  }

  get event(): HookEvent {
    return this.state.event;
  }

  get document(): DefinitionDocument {
    return this.state.document;
  }

  get tools(): readonly ToolName[] {
    return this.state.tools;
  }

  get blocks(): boolean {
    return this.state.blocks;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get signing(): SigningVersion | null {
    return this.state.signing;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get isDeleted(): boolean {
    return this.state.deleted;
  }

  private deletedBy(by: ChangeActor): HookDeleted {
    return new HookDeleted(
      this.id,
      this.teamId,
      this.key,
      ConfigurationChange.deleted(this.whatChanged, by),
    );
  }

  private get whatChanged() {
    return {
      resource: 'hook' as const,
      id: this.id.value,
      key: this.key.value,
    };
  }

  private with(
    change: Partial<State>,
    supplied = this.uncommittedSigningSecret,
  ): HookDefinition {
    const next = new HookDefinition({ ...this.state, ...change }, supplied);

    next.inheritEvents(this);

    return next;
  }

  private guardLive(): void {
    if (this.isDeleted) {
      throw new InconsistentStateError(
        'hook definition',
        'was changed after it was deleted',
      );
    }
  }
}
