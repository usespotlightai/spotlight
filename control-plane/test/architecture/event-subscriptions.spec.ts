import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  domainEventKindsDeclaredTwice,
  domainEventKindsWithVersions,
  eventSubscriptionsIn,
  eventSubscriptionViolations,
} from './event-subscriptions';
import { described } from './violation';

const PATH = 'contexts/memory/presentation/events/fixture.ts';
const SUBSCRIBER =
  '@shared-kernel/application/ports/domain-event-subscriber.port';

const problemsIn = (source: string): string[] =>
  eventSubscriptionsIn({
    path: PATH,
    tree: ts.createSourceFile(PATH, source, ts.ScriptTarget.Latest, true),
  }).map((violation) => violation.key.replace(`${PATH}: `, ''));

describe('event subscriptions', () => {
  it('accepts an own domain event and an upstream integration event', () => {
    expect(
      problemsIn(`import { subscribing } from '${SUBSCRIBER}';
        import { TASK_DELETED } from '@shared-kernel/application/integration-events/task-deleted.integration-event';
        const OWN = ['memory.used'];
        subscribing('memory.a', OWN, handle);
        subscribing('memory.b', [TASK_DELETED], handle);`),
    ).toEqual([]);
  });

  it('lets change notices map only own domain events', () => {
    expect(
      problemsIn(`import { noticing } from '@platform/live/change-notices';
        import { TASK_DELETED } from '@shared-kernel/application/integration-events/task-deleted.integration-event';
        noticing('memory.a', ['memory.used'], notice);
        noticing('memory.b', ['task.opened', TASK_DELETED], notice);`),
    ).toEqual([
      'memory.b hears the domain event task.opened of work',
      'memory.b hears the integration event work.task-deleted.v1 outside a subscriber',
    ]);
  });

  it('lets an integration event matcher hear only own domain events or a sanctioned matcher', () => {
    expect(
      problemsIn(`import { publishingWhere } from '@shared-kernel/application/ports/integration-event-mapper.port';
        import { changesConfiguration } from '@shared-kernel/domain/events/configuration-changed';
        const asCode = (event) => changesConfiguration(event) && fromATool(event);
        const opened = (event) => event.kind === 'task.opened';
        publishingWhere('memory.a', asCode, publish);
        publishingWhere('memory.b', opened, publish);`),
    ).toEqual(['memory.b hears the domain event task.opened of work']);
  });

  it('finds a change notice built by hand or registered through a member', () => {
    expect(
      problemsIn(`const custom = { name: 'memory.a', kinds: ['memory.used'], notices };
        mappers.noticing('memory.b', ['memory.used'], notice);`),
    ).toEqual([
      'builds a change notice without noticing',
      'calls mappers.noticing, which the check cannot follow',
    ]);
  });

  it('finds a subscriber built by hand and a kind it cannot resolve', () => {
    expect(
      problemsIn(`import { subscribing } from '${SUBSCRIBER}';
        subscribing('memory.a', ['memory.used', dynamicKind()], handle);
        const custom = { name: 'memory.b', kinds: ['memory.used'], handle };`),
    ).toEqual([
      'memory.a hears dynamicKind(), which the check cannot resolve',
      'builds a subscriber without subscribing or projecting',
    ]);
  });

  it('finds a subscriber class and a registration it cannot follow', () => {
    expect(
      problemsIn(`import type { DomainEventSubscriber } from '${SUBSCRIBER}';
        class Custom implements DomainEventSubscriber {}
        registry.subscribing('memory.a', ['memory.used'], handle);`),
    ).toEqual([
      'declares a subscriber class without subscribing or projecting',
      'calls registry.subscribing, which the check cannot follow',
    ]);
  });

  it('finds a sink, which hears every context it names', () => {
    expect(
      problemsIn(`import { subscribing } from '${SUBSCRIBER}';
        subscribers.registerSink({ subscriber: subscribing('memory.a', [], handle), prefixes: ['insights.'], retry: null });`),
    ).toEqual([
      'memory.a hears no kind the check can resolve',
      'calls subscribers.registerSink, which only the platform may call',
    ]);
  });

  it('finds another context domain event heard by its kind', () => {
    expect(
      problemsIn(`import { subscribing } from '${SUBSCRIBER}';
        subscribing('memory.a', ['task.opened'], handle);`),
    ).toEqual(['memory.a hears the domain event task.opened of work']);
  });

  it('finds an integration event named by string', () => {
    expect(
      problemsIn(`import { subscribing } from '${SUBSCRIBER}';
        subscribing('memory.a', ['work.task-deleted.v1'], handle);`),
    ).toEqual([
      'memory.a names the integration event work.task-deleted.v1 by string',
    ]);
  });

  it('finds a downstream integration event behind a constant', () => {
    expect(
      problemsIn(`import { subscribing } from '${SUBSCRIBER}';
        import { STATION_ALERT_FIRED } from '@shared-kernel/application/integration-events/station-alert-fired.integration-event';
        const HEARD = { fired: STATION_ALERT_FIRED };
        subscribing('memory.a', [HEARD.fired], handle);`),
    ).toEqual([
      'memory.a hears insights.station-alert-fired.v1 of insights, which is not upstream',
    ]);
  });

  it('finds a projection of another context domain event', () => {
    expect(
      problemsIn(`import { projecting } from '@shared-kernel/application/ports/event-projection.port';
        const opened = (event) => event.kind === 'task.opened';
        projecting('memory.a', opened, project);`),
    ).toEqual(['memory.a hears the domain event task.opened of work']);
  });

  it('gives every domain event kind one owning context', () => {
    expect(domainEventKindsDeclaredTwice()).toEqual([]);
  });

  it('gives no domain event kind a version, so that no integration event prefix matches one', () => {
    expect(domainEventKindsWithVersions()).toEqual([]);
  });

  it('hears only its own domain events and upstream integration events', () => {
    expect(described(eventSubscriptionViolations())).toEqual([]);
  }, 60_000);
});
