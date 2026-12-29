import { EgressCreated } from '@runners/domain/events/egress-created.event';
import { EgressDeleted } from '@runners/domain/events/egress-deleted.event';
import { EgressUpdated } from '@runners/domain/events/egress-updated.event';
import { HostBecameReady } from '@runners/domain/events/host-became-ready.event';
import { HostOutageBegan } from '@runners/domain/events/host-outage-began.event';
import { HostOutageEnded } from '@runners/domain/events/host-outage-ended.event';
import { HostStartedReportingSandbox } from '@runners/domain/events/host-started-reporting-sandbox.event';
import { HostStoppedReportingSandbox } from '@runners/domain/events/host-stopped-reporting-sandbox.event';
import { KeptServersChanged } from '@runners/domain/events/kept-servers-changed.event';
import { RunnerEnded } from '@runners/domain/events/runner-ended.event';
import { RunnerPoolCreated } from '@runners/domain/events/runner-pool-created.event';
import { RunnerPoolDeleted } from '@runners/domain/events/runner-pool-deleted.event';
import { RunnerPoolUpdated } from '@runners/domain/events/runner-pool-updated.event';
import { RunnerTrustCreated } from '@runners/domain/events/runner-trust-created.event';
import { RunnerTrustDeleted } from '@runners/domain/events/runner-trust-deleted.event';
import { RunnerTrustUpdated } from '@runners/domain/events/runner-trust-updated.event';
import { SandboxBecameIdle } from '@runners/domain/events/sandbox-became-idle.event';
import { SandboxDrained } from '@runners/domain/events/sandbox-drained.event';
import { SandboxLost } from '@runners/domain/events/sandbox-lost.event';
import { SandboxPortsChanged } from '@runners/domain/events/sandbox-ports-changed.event';
import { SandboxRequested } from '@runners/domain/events/sandbox-requested.event';
import { WorkspaceRunnersCreated } from '@runners/domain/events/workspace-runners-created.event';
import { WorkspaceRunnersDeleted } from '@runners/domain/events/workspace-runners-deleted.event';
import { WorkspaceRunnersUpdated } from '@runners/domain/events/workspace-runners-updated.event';
import {
  BaseBuild,
  BaseBuildReport,
  BaseTimings,
} from '@runners/domain/value-objects/base-build.vo';
import { BootId } from '@runners/domain/value-objects/boot-id.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { EgressChangeDetail } from '@runners/domain/value-objects/egress-change-detail.vo';
import { EgressId } from '@runners/domain/value-objects/egress-id.vo';
import { EgressKey } from '@runners/domain/value-objects/egress-key.vo';
import { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import { EgressTraffic } from '@runners/domain/value-objects/egress-traffic.vo';
import { EgressUrl } from '@runners/domain/value-objects/egress-url.vo';
import { EncryptedProvisionSecret } from '@runners/domain/value-objects/encrypted-provision-secret.vo';
import { HarnessVersion } from '@runners/domain/value-objects/harness-version.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { HostImage } from '@runners/domain/value-objects/host-image.vo';
import { HostOutageId } from '@runners/domain/value-objects/host-outage-id.vo';
import { HostRelease } from '@runners/domain/value-objects/host-release.vo';
import { HostReport } from '@runners/domain/value-objects/host-report.vo';
import { InstalledHarness } from '@runners/domain/value-objects/installed-harness.vo';
import { KeptServer } from '@runners/domain/value-objects/kept-server.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { MaxRuns } from '@runners/domain/value-objects/max-runs.vo';
import {
  PlatformAccess,
  PullAccess,
  PushAccess,
} from '@runners/domain/value-objects/pool-access.vo';
import { PoolKey } from '@runners/domain/value-objects/pool-key.vo';
import { PoolOccupancy } from '@runners/domain/value-objects/pool-occupancy.vo';
import { ProvisionHold } from '@runners/domain/value-objects/provision-hold.vo';
import { ProvisionUrl } from '@runners/domain/value-objects/provision-url.vo';
import { RotationVersion } from '@runners/domain/value-objects/rotation-version.vo';
import { RunnerLabels } from '@runners/domain/value-objects/runner-labels.vo';
import { RunnerPoolChangeDetail } from '@runners/domain/value-objects/runner-pool-change-detail.vo';
import { RunnerTrustId } from '@runners/domain/value-objects/runner-trust-id.vo';
import { RunnerWork } from '@runners/domain/value-objects/runner-work.vo';
import { SandboxDrainPolicy } from '@runners/domain/value-objects/sandbox-drain-policy.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxLease } from '@runners/domain/value-objects/sandbox-lease.vo';
import { SandboxReport } from '@runners/domain/value-objects/sandbox-report.vo';
import { ServerCommand } from '@runners/domain/value-objects/server-command.vo';
import { TokenHolder } from '@runners/domain/value-objects/token-holder.vo';
import { TokenUsage } from '@runners/domain/value-objects/token-usage.vo';
import { TrustKey } from '@runners/domain/value-objects/trust-key.vo';
import { TrustedWorkload } from '@runners/domain/value-objects/trusted-workload.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';
import { WorkspaceRunnersId } from '@runners/domain/value-objects/workspace-runners-id.vo';

export const RUNNERS_PAYLOAD_TYPES = [
  CredentialSource,
  EgressChangeDetail,
  EgressId,
  EgressKey,
  EgressReference,
  EgressTraffic,
  EgressUrl,
  EncryptedProvisionSecret,
  ProvisionHold,
  HarnessVersion,
  HostId,
  HostImage,
  HostOutageId,
  HostRelease,
  HostReport,
  BootId,
  InstalledHarness,
  MaxRuns,
  PoolKey,
  PoolOccupancy,
  RunnerWork,
  ProvisionUrl,
  PlatformAccess,
  PullAccess,
  PushAccess,
  RotationVersion,
  RunnerPoolChangeDetail,
  RunnerLabels,
  WorkingCopyStore,
  RunnerTrustId,
  SandboxDrainPolicy,
  SandboxKey,
  KeptServer,
  SandboxLease,
  BaseBuild,
  BaseBuildReport,
  BaseTimings,
  SandboxReport,
  LeaseHolder,
  ListeningPort,
  ServerCommand,
  TokenHolder,
  TokenUsage,
  TrustKey,
  TrustedWorkload,
  WarmPart,
  WorkspaceRunnersId,
  EgressCreated,
  EgressUpdated,
  EgressDeleted,
  HostBecameReady,
  HostOutageBegan,
  HostOutageEnded,
  HostStartedReportingSandbox,
  HostStoppedReportingSandbox,
  RunnerEnded,
  SandboxBecameIdle,
  SandboxDrained,
  SandboxLost,
  SandboxPortsChanged,
  KeptServersChanged,
  SandboxRequested,
  RunnerPoolCreated,
  RunnerPoolUpdated,
  RunnerPoolDeleted,
  RunnerTrustCreated,
  RunnerTrustUpdated,
  RunnerTrustDeleted,
  WorkspaceRunnersCreated,
  WorkspaceRunnersDeleted,
  WorkspaceRunnersUpdated,
] as const;
