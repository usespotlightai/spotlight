import { CreateHookCommand } from '@integrations/application/commands/create-hook.command';
import { CreateHookHandler } from '@integrations/application/commands/handlers/create-hook.handler';
import { UpdateHookHandler } from '@integrations/application/commands/handlers/update-hook.handler';
import { UpdateHookCommand } from '@integrations/application/commands/update-hook.command';
import type {
  HookCompilerPort,
  SigningSecretInput,
} from '@integrations/application/ports/hook-compiler.port';
import type { EnabledTools } from '@integrations/application/services/enabled-tools.service';
import type { HookAllowancesService } from '@integrations/application/services/hook-allowances.service';
import { HookDefinition } from '@integrations/domain/aggregates/hook-definition.aggregate';
import type { HookDefinitionRepository } from '@integrations/domain/repositories/hook-definition.repository';
import type { HookRefusal } from '@integrations/domain/services/hook-refusals';
import { DefinitionDocument } from '@integrations/domain/value-objects/definition-document.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { HookEvent } from '@integrations/domain/value-objects/hook-event.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookMatch } from '@integrations/domain/value-objects/hook-match.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import { Hook } from '@integrations/domain/value-objects/hook.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import {
  access,
  creates,
  TEAM,
  teams,
} from '@integrations/integrations.resources.fake-spec';
import type { CredentialEncryptionPort } from '@secrets/application/ports/credential-encryption.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { HostAllowList } from '@shared-kernel/domain/value-objects/host-allow-list.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const SEARCH = ToolName.of('grafana.search');

const EVENT = HookEvent.of('tool.used');

const KEY = HookKey.of('grafana-reads');

const SUPPLIED = {
  secret: `whsec_${Buffer.from('s'.repeat(32)).toString('base64')}`,
  version: 1,
};

const KEPT = { secret: null, version: 1 };

const compiling = (
  secret: SigningSecretInput,
  refusedOnSaving: readonly HookRefusal[] = [],
): HookCompilerPort => ({
  compile: () => ({
    ok: true,
    hook: Hook.of({
      when: null,
      key: KEY,
      event: EVENT,
      match: HookMatch.of(
        {
          tools: [SEARCH],
          lines: [],
          stations: [],
          repositories: [],
          paths: [],
        },
        EVENT,
      ),
      steps: [{ name: HookStepName.of('look'), kind: 'call', tool: SEARCH }],
      signing: 'hmac',
      failure: 'continue',
      timeoutSeconds: 10,
      briefs: false,
    }),
    document: DefinitionDocument.of({ key: KEY.value }),
    secret,
    refusedOnSaving,
  }),
});

const stored = HookDefinition.rehydrate({
  id: HookDefinitionId.of('hook_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TEAM,
  key: KEY,
  event: EVENT,
  document: DefinitionDocument.of({ key: KEY.value }),
  tools: [SEARCH],
  blocks: false,
  signing: { version: 1 },
  version: 3,
});

const saving = (
  secret: SigningSecretInput,
  refusedOnSaving: readonly HookRefusal[] = [],
) => {
  const steps: string[] = [];
  const allowances = partial<HookAllowancesService>({
    hostsOf: async () => {
      steps.push('hosts');
      return HostAllowList.none;
    },
    onTeam: async () => {
      steps.push('tools');
      return {
        provided: [SEARCH],
        signsTokens: false,
        allowsHost: () => true,
      };
    },
  });
  const enabledTools = partial<EnabledTools>({
    lock: async () => {
      steps.push('lock');
    },
  });
  const encryption = partial<CredentialEncryptionPort>({
    ready: async () => {
      steps.push('key');
    },
  });
  const definitions = partial<HookDefinitionRepository>({
    withId: async () => stored,
    save: async () => {
      steps.push('save');
    },
  });
  const transaction: TransactionPort = {
    inTransaction: (work) => {
      steps.push('begin');
      return work();
    },
  };

  return {
    steps,
    create: () =>
      new CreateHookHandler(
        access(),
        teams(),
        compiling(secret, refusedOnSaving),
        allowances,
        enabledTools,
        encryption,
        definitions,
        creates(),
        { generate: () => 'hook_2' },
        transaction,
      ).execute(
        new CreateHookCommand(TEAM.value, actorFor('user_1'), 'key-1', {}),
      ),
    update: () =>
      new UpdateHookHandler(
        access(),
        compiling(secret, refusedOnSaving),
        allowances,
        enabledTools,
        encryption,
        definitions,
        transaction,
      ).execute(new UpdateHookCommand('hook_1', actorFor('user_1'), 3, {})),
  };
};

describe('saving a hook', () => {
  it.each(['create', 'update'] as const)(
    'reads the hosts and gets the key before it locks, and the tools after, on %s',
    async (kind) => {
      const { steps, ...saves } = saving(SUPPLIED);

      await saves[kind]();

      expect(steps).toEqual(['hosts', 'key', 'begin', 'lock', 'tools', 'save']);
    },
  );

  it.each(['create', 'update'] as const)(
    'names all that no hook is saved with at once, and saves nothing, on %s',
    async (kind) => {
      const { steps, ...saves } = saving(SUPPLIED, [
        { at: FieldPath.of(['match', 'paths', 0]), reason: 'matches no file' },
        { at: FieldPath.of(['steps', 0]), reason: 'goes nowhere' },
      ]);

      await expect(saves[kind]()).resolves.toEqual({
        outcome: 'invalid',
        problems: [
          ConfigurationProblem.of({
            path: 'hooks/grafana-reads',
            at: FieldPath.of(['match', 'paths', 0]),
            reason: 'matches no file',
          }),
          ConfigurationProblem.of({
            path: 'hooks/grafana-reads',
            at: FieldPath.of(['steps', 0]),
            reason: 'goes nowhere',
          }),
        ],
      });
      expect(steps).not.toContain('save');
    },
  );

  it('asks for no key when the signing secret stays', async () => {
    const { steps, update } = saving(KEPT);

    await update();

    expect(steps).toEqual(['hosts', 'begin', 'lock', 'tools', 'save']);
  });
});
