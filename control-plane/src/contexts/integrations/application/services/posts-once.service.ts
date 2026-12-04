import type { DefinedIntegration } from '@integrations/application/ports/defined-integrations.port';
import type {
  CallAuth,
  IntegrationRuntimePort,
  PostPayload,
  PostResult,
} from '@integrations/application/ports/integration-runtime.port';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import type { EffectScopePort } from '@shared-kernel/application/ports/effect-scope.port';
import type { EffectsPort } from '@shared-kernel/application/ports/effects.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { performOnce } from '@shared-kernel/application/services/perform-once';
import type { TaskMark } from '@work/application/contracts/happenings.contract';

const markOf = (stored: unknown): TaskMark[] =>
  typeof stored === 'object' &&
  stored !== null &&
  'kind' in stored &&
  'value' in stored &&
  typeof stored.kind === 'string' &&
  typeof stored.value === 'string'
    ? [{ kind: stored.kind, value: stored.value }]
    : [];

const marksOf = (stored: unknown): readonly TaskMark[] =>
  Array.isArray(stored) ? stored.flatMap(markOf) : [];

export class PostsOnce {
  constructor(
    private readonly runtime: IntegrationRuntimePort,
    private readonly effects: EffectsPort,
    private readonly scope: EffectScopePort,
    private readonly log: LoggerPort,
  ) {}

  async post(
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    event: string,
    payload: PostPayload,
    callAuth: () => Promise<CallAuth>,
    subject: string | null,
  ): Promise<readonly PostResult[]> {
    const posting = async () =>
      this.runtime.post(
        definitions,
        integration,
        event,
        payload,
        await callAuth(),
      );
    const scope = this.scope.current();

    if (scope === null) {
      return posting();
    }

    const performed = await performOnce(
      this.effects,
      subject === null
        ? {
            scope,
            key: null,
            request: { post: integration.key.value, event, payload },
          }
        : {
            scope,
            key: `post:${integration.key.value}:${event}:${subject}`,
            request: null,
          },
      posting,
      (results) => ({
        kind: 'settles',
        stored: results.flatMap((each) =>
          each.kind === 'posted' ? each.marks : [],
        ),
      }),
    );

    switch (performed.kind) {
      case 'performed':
        return performed.result;
      case 'replayed':
        return [{ kind: 'posted', marks: marksOf(performed.stored) }];
      case 'may-have-taken-effect':
        this.log.warn(
          { scope, integration: integration.key.value, event, subject },
          'An earlier delivery may already have posted this notice, so Spotlight posts nothing',
        );

        return [];
    }
  }
}
