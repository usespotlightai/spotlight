import type { RecordRunUsage } from '@runs/application/events/handlers/record-run-usage.handler';
import type { BriefingMarks } from '@runs/application/services/briefing-marks.service';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { PauseMarks } from '@runs/application/services/pause-marks.service';
import type { ProvisionFailureMarks } from '@runs/application/services/provision-failure-marks.service';
import type { QueuedRunKeys } from '@runs/application/services/queued-run-keys.service';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import type { RunCredentials } from '@runs/application/services/run-credentials.service';
import type { RunnerLeases } from '@runs/application/services/runner-leases.service';
import type { SandboxLeases } from '@runs/application/services/sandbox-leases.service';
import type { RunBriefed } from '@runs/domain/events/run-briefed.event';
import type { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import type { RunCredentialRejected } from '@runs/domain/events/run-credential-rejected.event';
import type { RunEnded } from '@runs/domain/events/run-ended.event';
import type { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import type { RunLeaseExpired } from '@runs/domain/events/run-lease-expired.event';
import type { RunPaused } from '@runs/domain/events/run-paused.event';
import type { RunProvisionFailed } from '@runs/domain/events/run-provision-failed.event';
import type { RunRequeued } from '@runs/domain/events/run-requeued.event';
import type { RunReservationDropped } from '@runs/domain/events/run-reservation-dropped.event';
import type { RunSecretsNotAllowed } from '@runs/domain/events/run-secrets-not-allowed.event';
import type { RunSuspended } from '@runs/domain/events/run-suspended.event';
import type { RunUnclaimed } from '@runs/domain/events/run-unclaimed.event';
import type { RunUnfetched } from '@runs/domain/events/run-unfetched.event';
import type { RunUsageLimited } from '@runs/domain/events/run-usage-limited.event';
import {
  LINE_CHANGED,
  type LineChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/line-changed.integration-event';
import {
  SECRET_CHANGED,
  type SecretChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/secret-changed.integration-event';
import {
  WORKSPACE_RUNNERS_CHANGED,
  type WorkspaceRunnersChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-runners-changed.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ENDED = ['run.ended', 'run.exhausted', 'run.cancelled'];

const LEFT = [
  'run.lease-expired',
  'run.suspended',
  'run.unfetched',
  'run.usage-limited',
  'run.credential-rejected',
  'run.secrets-not-allowed',
];

type Ended = RunEnded | RunExhausted | RunCancelled;

type Left =
  | RunLeaseExpired
  | RunSuspended
  | RunUnfetched
  | RunUsageLimited
  | RunCredentialRejected
  | RunSecretsNotAllowed;

// An attempt that left its runner, or was never taken, before it showed whether the hold's cause is gone; one that reported its turn changes the hold as it completes, also when its run is suspended then.
const LEFT_SHORT_OF_THE_LIMIT = [
  'run.lease-expired',
  'run.unfetched',
  'run.unclaimed',
  'run.requeued',
  'run.ended',
];

type LeftShortOfTheLimit =
  | RunLeaseExpired
  | RunUnfetched
  | RunUnclaimed
  | RunRequeued
  | RunEnded;

// A run that ended names its runner only for a turn or a stop. Without one the word frees any try of the run, which is right, since the run is claimed no more.
const runnerLeftIn = (event: LeftShortOfTheLimit): RunnerId | null =>
  event.kind === 'run.ended' ? event.claimedBy : event.runner;

export const runsSubscribers = (reactions: {
  credentials: RunCredentials;
  runners: RunnerLeases;
  sandboxes: SandboxLeases;
  pauseMarks: PauseMarks;
  briefingMarks: BriefingMarks;
  provisionFailures: ProvisionFailureMarks;
  usages: RecordRunUsage;
  queuedRunStores: QueuedRunStores;
  harnessHolds: HarnessHolds;
  queuedRunKeys: QueuedRunKeys;
}): readonly DomainEventSubscriber[] => [
  subscribing<Ended>('runs.end-secret-grants-of-ended-run', ENDED, (event) =>
    reactions.credentials.endGrantsOf(event),
  ),
  subscribing<Left>('runs.lose-secret-lease-of-ended-attempt', LEFT, (event) =>
    reactions.credentials.loseGrantLeaseOf(event),
  ),
  subscribing<Ended>('runs.end-runner-of-ended-run', ENDED, (event) =>
    reactions.runners.runEnded(event.runId, event.endedAt),
  ),
  subscribing<Ended>('runs.release-sandbox-of-ended-run', ENDED, (event) =>
    reactions.sandboxes.runEnded(event.runId),
  ),
  subscribing<Left>('runs.release-sandbox-of-left-run', LEFT, (event) =>
    reactions.sandboxes.runLeft(event.runId, event.attempt.number),
  ),
  subscribing<Left>('runs.release-runner-that-left-its-run', LEFT, (event) =>
    reactions.runners.runLeft(event.runner, event.at),
  ),
  subscribing<LeftShortOfTheLimit>(
    'runs.free-usage-limit-probe-of-left-run',
    LEFT_SHORT_OF_THE_LIMIT,
    async (event) => {
      if (event.kind === 'run.ended' && event.reported) {
        return;
      }

      await reactions.harnessHolds.probeLeft(
        event.workspaceId,
        event.runId,
        runnerLeftIn(event),
      );
    },
  ),
  subscribing<RunPaused>(
    'runs.journal-when-a-run-paused',
    ['run.paused'],
    (event, record) => reactions.pauseMarks.onRunPaused(event, record),
  ),
  subscribing<RunBriefed>(
    'runs.journal-when-a-run-was-briefed',
    ['run.briefed'],
    (event, record) => reactions.briefingMarks.onRunBriefed(event, record),
  ),
  subscribing<RunProvisionFailed>(
    'runs.journal-when-provisioning-failed',
    ['run.provision-failed'],
    (event, record) =>
      reactions.provisionFailures.onProvisionFailed(event, record),
  ),
  subscribing<RunReservationDropped>(
    'runs.release-reserved-runner',
    ['run.reservation-dropped'],
    (event) => reactions.runners.reservationDropped(event.runner.value),
  ),
  subscribing<RunEnded>(
    'runs.record-run-usage.completed',
    ['run.ended'],
    (event) => reactions.usages.onRunEnded(event),
  ),
  subscribing<RunExhausted>(
    'runs.record-run-usage.exhausted',
    ['run.exhausted'],
    (event) => reactions.usages.onRunEnded(event),
  ),
  subscribing<RunCancelled>(
    'runs.record-run-usage.cancelled',
    ['run.cancelled'],
    (event) => reactions.usages.onRunEnded(event),
  ),
  subscribing<LineChangedIntegrationEvent>(
    'runs.move-queued-runs-to-their-line-store',
    [LINE_CHANGED],
    async (event) => {
      if (event.deleted) {
        return;
      }

      await reactions.queuedRunStores.lineChanged(
        WorkspaceId.of(event.workspaceId),
        LineId.of(event.lineId),
      );
    },
  ),
  subscribing<WorkspaceRunnersChangedIntegrationEvent>(
    'runs.move-queued-runs-to-their-workspace-store',
    [WORKSPACE_RUNNERS_CHANGED],
    (event) =>
      reactions.queuedRunStores.workspaceChanged(
        WorkspaceId.of(event.workspaceId),
      ),
  ),
  subscribing<SecretChangedIntegrationEvent>(
    'runs.retry-harness-held-for-its-credential-when-its-key-changed',
    [SECRET_CHANGED],
    (event, record) =>
      reactions.harnessHolds.keyChanged(
        WorkspaceId.of(event.workspaceId),
        event.name,
        record.recordedAt,
      ),
  ),
  subscribing<SecretChangedIntegrationEvent>(
    'runs.key-queued-runs-with-the-harness-keys-held-now',
    [SECRET_CHANGED],
    (event) =>
      reactions.queuedRunKeys.keyChanged(
        WorkspaceId.of(event.workspaceId),
        event.name,
      ),
  ),
];
