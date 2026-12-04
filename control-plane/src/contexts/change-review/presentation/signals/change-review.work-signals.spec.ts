import { CHANGE_REVIEW_WORK_SIGNALS } from '@change-review/presentation/signals/change-review.work-signals';
import { WorkSignalMappers } from '@platform/signals/work-signal-mappers';
import { workIn } from '@shared-kernel/application/ports/work-signals.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const topicsOf = (kind: string) => {
  const mappers = new WorkSignalMappers();
  mappers.register(CHANGE_REVIEW_WORK_SIGNALS);
  const event = { kind, workspaceId: WorkspaceId.of('ws_1') } as DomainEvent;

  return mappers.of([event], () => {
    throw new Error('a mapper failed');
  });
};

describe('CHANGE_REVIEW_WORK_SIGNALS', () => {
  it.each([
    'push-diff.recorded',
    'push-diff.requeued',
    'push-diff.unclaimed',
    'push-diff.reservation-dropped',
    'stack-check.queued',
    'stack-check.unclaimed',
    'stack-check.redrafted',
    'stack-check.reservation-dropped',
  ])('wakes claims for work in the workspace on %s', (kind) => {
    expect(topicsOf(kind)).toEqual([workIn('ws_1')]);
  });

  it('wakes no claim when a check is claimed', () => {
    expect(topicsOf('stack-check.claimed')).toEqual([]);
  });
});
