import { WorkSignalMappers } from '@platform/signals/work-signal-mappers';
import { RUNS_WORK_SIGNALS } from '@runs/presentation/signals/runs.work-signals';
import {
  callsIn,
  workIn,
} from '@shared-kernel/application/ports/work-signals.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const topicsOf = (kind: string) => {
  const mappers = new WorkSignalMappers();
  mappers.register(RUNS_WORK_SIGNALS);
  const event = { kind, workspaceId: WorkspaceId.of('ws_1') } as DomainEvent;

  return mappers.of([event], () => {
    throw new Error('a mapper failed');
  });
};

describe('RUNS_WORK_SIGNALS', () => {
  it.each([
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
  ])('wakes claims for work in the workspace on %s', (kind) => {
    expect(topicsOf(kind)).toEqual([workIn('ws_1')]);
  });

  it('wakes claims for calls in the workspace when a call is queued', () => {
    expect(topicsOf('network-call.queued')).toEqual([callsIn('ws_1')]);
  });

  it('wakes no claim when a run is claimed, since that leaves less to claim', () => {
    expect(topicsOf('run.claimed')).toEqual([]);
  });
});
