import {
  HookDefinition,
  type SigningSecretChange,
} from '@integrations/domain/aggregates/hook-definition.aggregate';
import { HookCreated } from '@integrations/domain/events/hook-created.event';
import { HookDeleted } from '@integrations/domain/events/hook-deleted.event';
import { HookUpdated } from '@integrations/domain/events/hook-updated.event';
import { HookDefinitionVersionConflictError } from '@integrations/domain/exceptions/hook-definition-version-conflict.error';
import { InvalidHookError } from '@integrations/domain/exceptions/invalid-hook.error';
import { DefinitionDocument } from '@integrations/domain/value-objects/definition-document.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { HookEvent } from '@integrations/domain/value-objects/hook-event.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookMatch } from '@integrations/domain/value-objects/hook-match.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import { Hook } from '@integrations/domain/value-objects/hook.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SigningSecret } from '@shared-kernel/domain/value-objects/signing-secret.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');

const WORKSPACE = WorkspaceId.of('workspace_1');

const ID = HookDefinitionId.of('hook_1');

const BY = changeActorIn();

const secret = (fill: string) =>
  SigningSecret.of(`whsec_${Buffer.from(fill.repeat(32)).toString('base64')}`);

const hook = ({
  key = 'grafana-reads',
  tools = ['grafana.search'],
  // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- widens the default to every signing
  signing = 'hmac' as 'hmac' | 'oidc' | null,
} = {}) =>
  Hook.of({
    when: null,
    key: HookKey.of(key),
    event: HookEvent.of('tool.used'),
    match: HookMatch.of(
      {
        tools: tools.map((tool) => ToolName.of(tool)),
        lines: [],
        stations: [],
        repositories: [],
        paths: [],
      },
      HookEvent.of('tool.used'),
    ),
    steps: [
      {
        name: HookStepName.of('notify'),
        kind: 'call',
        tool: ToolName.of('slack.post-message'),
      },
      {
        name: HookStepName.of('audit'),
        kind: 'request',
        url: new URL('https://audit.example.com'),
        headers: [],
        fromNetwork: false,
        placement: RunnerPlacement.anywhere(),
      },
    ],
    signing,
    failure: 'continue',
    timeoutSeconds: 10,
    briefs: false,
  });

const compiled = (options: Parameters<typeof hook>[0] = {}) => ({
  hook: hook(options),
  document: DefinitionDocument.of({ key: options.key ?? 'grafana-reads' }),
  refusedOnSaving: [],
});

const supplied = (fill: string, version: number): SigningSecretChange => ({
  kind: 'supplied',
  versioned: { secret: secret(fill), version },
});

const PROVIDED = {
  provided: [ToolName.of('grafana.search'), ToolName.of('slack.post-message')],
  signsTokens: false,
  allowsHost: (host: string) =>
    host === 'example.com' || host.endsWith('.example.com'),
};

const created = () =>
  HookDefinition.create({
    ...compiled(),
    id: ID,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    secret: supplied('a', 1),
    allowances: PROVIDED,
    by: BY,
  });

const rehydrated = (version = 3) =>
  HookDefinition.rehydrate({
    id: ID,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    key: HookKey.of('grafana-reads'),
    event: HookEvent.of('tool.used'),
    document: DefinitionDocument.of({ key: 'grafana-reads' }),
    tools: [ToolName.of('grafana.search'), ToolName.of('slack.post-message')],
    blocks: false,
    signing: { version: 1 },
    version,
  });

const CHANGED = {
  resource: 'hook' as const,
  id: ID.value,
  key: 'grafana-reads',
};

describe('HookDefinition', () => {
  it('is neither created nor changed with what no hook is saved with', () => {
    const refused = {
      ...compiled(),
      refusedOnSaving: [
        { at: FieldPath.of(['match', 'paths', 0]), reason: 'matches no file' },
      ],
    };
    const because = new InvalidHookError(
      FieldPath.of(['match', 'paths', 0]),
      'matches no file',
    );

    expect(() =>
      HookDefinition.create({
        ...refused,
        id: ID,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        secret: supplied('a', 1),
        allowances: PROVIDED,
        by: BY,
      }),
    ).toThrow(because);
    expect(() =>
      rehydrated().update(refused, supplied('a', 1), PROVIDED, BY),
    ).toThrow(because);
  });

  it('is created with the tools it uses and its secret to encrypt', () => {
    const hook = created();

    expect(hook.tools.map((tool) => tool.value)).toEqual([
      'grafana.search',
      'slack.post-message',
    ]);
    expect(hook.signing).toEqual({ version: 1 });
    expect(hook.uncommittedSigningSecret?.equals(secret('a'))).toBe(true);
    expect(hook.pullEvents()).toEqual([
      new HookCreated(
        ID,
        TEAM,
        HookKey.of('grafana-reads'),
        ConfigurationChange.created(CHANGED, BY),
      ),
    ]);
  });

  it('rejects a tool it calls that no integration offers, at that step', () => {
    expect(() =>
      HookDefinition.create({
        ...compiled(),
        id: ID,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        secret: supplied('a', 1),
        allowances: { ...PROVIDED, provided: [ToolName.of('grafana.search')] },
        by: BY,
      }),
    ).toThrow(
      expect.objectContaining({
        at: expect.objectContaining({ rendered: 'steps[0].call' }) as unknown,
      }),
    );
  });

  it('rejects a request to a host this Spotlight does not call', () => {
    expect(() =>
      HookDefinition.create({
        ...compiled(),
        id: ID,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        secret: supplied('a', 1),
        allowances: { ...PROVIDED, allowsHost: () => false },
        by: BY,
      }),
    ).toThrow(/audit.example.com, which is not an allowed outbound host/);
  });

  it('rejects OIDC signing where no key signs tokens', () => {
    expect(() =>
      HookDefinition.create({
        ...compiled({ signing: 'oidc' }),
        id: ID,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        secret: { kind: 'none' },
        allowances: PROVIDED,
        by: BY,
      }),
    ).toThrow(/needs a signing key/);
  });

  it('rejects a tool no integration of the team offers', () => {
    expect(() =>
      HookDefinition.create({
        ...compiled({ tools: ['grafana.search', 'grafana.gone'] }),
        id: ID,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        secret: supplied('a', 1),
        allowances: PROVIDED,
        by: BY,
      }),
    ).toThrow(InvalidHookError);
  });

  it('needs its secret when it signs with HMAC', () => {
    expect(() =>
      HookDefinition.create({
        ...compiled(),
        id: ID,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        secret: { kind: 'none' },
        allowances: PROVIDED,
        by: BY,
      }),
    ).toThrow(/required for HMAC signing/);
  });

  it('keeps its secret when updated at the same version', () => {
    const updated = rehydrated().update(
      compiled(),
      { kind: 'unchanged', version: 1 },
      PROVIDED,
      BY,
    );

    expect(updated.signing).toEqual({ version: 1 });
    expect(updated.uncommittedSigningSecret).toBeNull();
    expect(updated.pullEvents()).toEqual([
      new HookUpdated(
        ID,
        TEAM,
        HookKey.of('grafana-reads'),
        ConfigurationChange.updated(CHANGED, BY),
      ),
    ]);
  });

  it('takes a new secret when its version moves', () => {
    const updated = rehydrated().update(
      compiled(),
      supplied('b', 2),
      PROVIDED,
      BY,
    );

    expect(updated.signing).toEqual({ version: 2 });
    expect(updated.uncommittedSigningSecret?.equals(secret('b'))).toBe(true);
  });

  it('rejects a moved version without its new secret', () => {
    expect(() =>
      rehydrated().update(
        compiled(),
        { kind: 'unchanged', version: 2 },
        PROVIDED,
        BY,
      ),
    ).toThrow(/required when secretVersion changes/);
  });

  it('deletes its secret when it stops signing with HMAC', () => {
    const updated = rehydrated().update(
      compiled({ signing: 'oidc' }),
      { kind: 'none' },
      { ...PROVIDED, signsTokens: true },
      BY,
    );

    expect(updated.signing).toBeNull();
  });

  it('keeps its key for life', () => {
    expect(() =>
      rehydrated().update(
        compiled({ key: 'other' }),
        { kind: 'none' },
        PROVIDED,
        BY,
      ),
    ).toThrow(ImmutableFieldError);
  });

  it('rejects a stale version', () => {
    expect(() => rehydrated(3).assertVersion(2)).toThrow(
      HookDefinitionVersionConflictError,
    );
  });

  it('is deleted once', () => {
    const deleted = rehydrated().delete(BY);

    expect(deleted.isDeleted).toBe(true);
    expect(deleted.pullEvents()).toEqual([
      new HookDeleted(
        ID,
        TEAM,
        HookKey.of('grafana-reads'),
        ConfigurationChange.deleted(CHANGED, BY),
      ),
    ]);
    expect(() => deleted.delete(BY)).toThrow(InconsistentStateError);
  });

  it('remembers whether its compiled hook blocks on failure', () => {
    const written = (blocks: boolean) =>
      HookDefinition.rehydrate({
        id: ID,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        key: HookKey.of('grafana-reads'),
        event: HookEvent.of('tool.using'),
        document: DefinitionDocument.of({}),
        tools: [],
        blocks,
        signing: null,
        version: 1,
      });

    expect(written(true).blocks).toBe(true);
    expect(written(false).blocks).toBe(false);
  });
});
