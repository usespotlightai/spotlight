import type { AgentRecord } from '@agents/application/contracts/agent-record.contract';
import type { SecretReferenceAt } from '@configuration/application/dto/secret-reference-at.dto';
import type {
  HookConfigMatch,
  HookConfigSigning,
  HookConfigStep,
} from '@configuration/application/ports/hook-configs.port';
import type { LineDefinition } from '@lines/application/contracts/line-definition.contract';
export interface ExportableWorkingCopies {
  readonly store: string;
  readonly base: string | null;
}

export const EXPORTABLE_KINDS = [
  'workspace',
  'team',
  'line',
  'skill',
  'memory-set',
  'harness-profile',
  'integration',
  'hook',
  'secret',
  'oidc-trust',
  'runner-trust',
  'runner-pool',
  'egress',
  'workspace-runners',
  'team-judge',
  'agent',
] as const;

export type ExportableKind = (typeof EXPORTABLE_KINDS)[number];

interface Exportable {
  readonly id: string;
  readonly address: string;
}

interface WorkspaceOwned extends Exportable {
  readonly ownedBy: 'workspace';
}

interface TeamOwned extends Exportable {
  readonly ownedBy: 'team';
  readonly teamKey: string;
}

export type ExportableResourceDto =
  | (Exportable & {
      readonly kind: 'workspace';
      readonly slug: string;
      readonly name: string;
      readonly outboundHosts: readonly string[];
    })
  | (WorkspaceOwned & {
      readonly kind: 'team';
      readonly key: string;
      readonly name: string;
    })
  | (WorkspaceOwned & {
      readonly kind: 'secret';
      readonly name: string;
      readonly bindings: readonly {
        readonly host: string;
        readonly location: string;
        readonly name: string;
        readonly prefix: string;
      }[];
      readonly sandbox: string | null;
      readonly valueVersion: number | null;
    })
  | (WorkspaceOwned & {
      readonly kind: 'oidc-trust';
      readonly key: string;
      readonly issuer: string;
      readonly audience: string;
      readonly subject: string;
      readonly claims: Readonly<Record<string, string>>;
      readonly scopes: readonly string[];
      readonly lifetimeMinutes: number;
      readonly description: string;
    })
  | (WorkspaceOwned & {
      readonly kind: 'runner-trust';
      readonly key: string;
      readonly issuer: string;
      readonly subject: string;
      readonly audience: string;
      readonly labels: readonly string[];
      readonly workingCopies: ExportableWorkingCopies | null;
    })
  | (WorkspaceOwned & {
      readonly kind: 'runner-pool';
      readonly key: string;
      readonly labels: readonly string[];
      readonly maxRuns: number | null;
      readonly tokenVersion: number | null;
      readonly provision: {
        readonly url: string;
        readonly secretVersion: number | null;
        readonly egress: string | null;
        readonly egressTraffic: 'all' | 'bound';
      } | null;
      readonly workingCopies: ExportableWorkingCopies | null;
    })
  | (WorkspaceOwned & {
      readonly kind: 'egress';
      readonly key: string;
      readonly url: string;
      readonly tokenVersion: number | null;
    })
  | (WorkspaceOwned & {
      readonly kind: 'workspace-runners';
      readonly trusts: readonly string[];
      readonly pools: readonly string[];
      readonly workingCopies: { readonly store: string } | null;
    })
  | (TeamOwned & {
      readonly kind: 'line';
      readonly key: string;
      readonly definition: LineDefinition;
    })
  | (TeamOwned & {
      readonly kind: 'skill';
      readonly key: string;
      readonly files: Readonly<Record<string, string>>;
    })
  | (TeamOwned & {
      readonly kind: 'memory-set';
      readonly line: string | null;
      readonly station: string | null;
      readonly source: {
        readonly repository: string;
        readonly path: string;
      } | null;
      readonly files: Readonly<Record<string, string>>;
    })
  | (TeamOwned & {
      readonly kind: 'integration';
      readonly integration: string;
      readonly definition: Readonly<Record<string, unknown>>;
      readonly secretReferences: readonly SecretReferenceAt[];
    })
  | (TeamOwned & {
      readonly kind: 'hook';
      readonly key: string;
      readonly on: string;
      readonly match: HookConfigMatch;
      readonly when: string | null;
      readonly vars: Readonly<Record<string, string>>;
      readonly steps: readonly HookConfigStep[];
      readonly brief: string | null;
      readonly signing: HookConfigSigning | null;
      readonly failure: string | null;
      readonly timeoutSeconds: number | null;
    })
  | (TeamOwned & {
      readonly kind: 'agent';
      readonly agent: AgentRecord;
    })
  | (TeamOwned & {
      readonly kind: 'team-judge';
      readonly harness: string;
      readonly profile: string;
      readonly model: string;
      readonly effort: string;
    })
  | (TeamOwned & {
      readonly kind: 'harness-profile';
      readonly key: string;
      readonly permissions: {
        readonly allow: readonly string[];
        readonly ask: readonly string[];
        readonly deny: readonly string[];
      };
      readonly mcpServers: readonly {
        readonly name: string;
        readonly command: string;
        readonly args: readonly string[];
        readonly env: Readonly<Record<string, string>>;
      }[];
      readonly native: Readonly<Record<string, unknown>>;
      readonly secrets: readonly string[];
      readonly env: Readonly<Record<string, string>>;
      readonly secretReferences: readonly SecretReferenceAt[];
    });

export interface ExportableProviderDto {
  readonly source: string;
  readonly version: string;
  readonly url: string;
}

export interface ExportableConfigurationDto {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly provider: ExportableProviderDto;
  readonly resources: readonly ExportableResourceDto[];
}

export interface ExportableResourceConfigurationDto {
  readonly configuration: ExportableConfigurationDto;
  readonly resource: ExportableResourceDto;
}
