import {
  signalling,
  type WorkSignalMapper,
} from '@platform/signals/work-signal-mappers';
import type { NetworkCallQueued } from '@runs/domain/events/network-call-queued.event';
import type { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import type { RunCredentialRejected } from '@runs/domain/events/run-credential-rejected.event';
import type { RunEnded } from '@runs/domain/events/run-ended.event';
import type { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import type { RunLeaseExpired } from '@runs/domain/events/run-lease-expired.event';
import type { RunProvisionFailed } from '@runs/domain/events/run-provision-failed.event';
import type { RunQueued } from '@runs/domain/events/run-queued.event';
import type { RunRequeued } from '@runs/domain/events/run-requeued.event';
import type { RunReservationDropped } from '@runs/domain/events/run-reservation-dropped.event';
import type { RunResumed } from '@runs/domain/events/run-resumed.event';
import type { RunSecretsNotAllowed } from '@runs/domain/events/run-secrets-not-allowed.event';
import type { RunSuspended } from '@runs/domain/events/run-suspended.event';
import type { RunUnclaimed } from '@runs/domain/events/run-unclaimed.event';
import type { RunUnfetched } from '@runs/domain/events/run-unfetched.event';
import type { RunUsageLimited } from '@runs/domain/events/run-usage-limited.event';
import {
  callsIn,
  workIn,
} from '@shared-kernel/application/ports/work-signals.port';

type ClaimableChange =
  | RunQueued
  | RunRequeued
  | RunUnclaimed
  | RunReservationDropped
  | RunLeaseExpired
  | RunProvisionFailed
  | RunResumed
  | RunEnded
  | RunCancelled
  | RunExhausted
  | RunSuspended
  | RunUnfetched
  | RunUsageLimited
  | RunCredentialRejected
  | RunSecretsNotAllowed;

export const RUNS_WORK_SIGNALS: readonly WorkSignalMapper[] = [
  signalling<ClaimableChange>(
    'runs.claimable-runs-changed',
    [
      'run.queued',
      'run.requeued',
      'run.unclaimed',
      'run.reservation-dropped',
      'run.lease-expired',
      'run.provision-failed',
      'run.resumed',
      'run.ended',
      'run.cancelled',
      'run.exhausted',
      'run.suspended',
      'run.unfetched',
      'run.usage-limited',
      'run.credential-rejected',
      'run.secrets-not-allowed',
    ],
    (event) => workIn(event.workspaceId.value),
  ),
  signalling<NetworkCallQueued>(
    'runs.network-call-queued',
    ['network-call.queued'],
    (event) => callsIn(event.workspaceId.value),
  ),
];
