import type {
  ReplayStartDecision,
  ReplayStartHooksPort,
} from '@replays/application/ports/replay-start-hooks.port';
import type { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type {
  TrialStartDecision,
  TrialStartHooksPort,
} from '@work/application/ports/trial-start-hooks.port';

const decisionOf = (decision: TrialStartDecision): ReplayStartDecision =>
  decision.kind === 'allowed'
    ? {
        kind: 'allowed',
        sections: decision.sections.map(({ hook, text }) => ({ hook, text })),
        skipped: decision.skipped.map(({ hook, because }) => ({
          hook,
          because,
        })),
      }
    : decision;

export class ReplayStartHooks implements ReplayStartHooksPort {
  constructor(private readonly hooks: TrialStartHooksPort) {}

  async before(
    run: RunId,
    until: Date,
    planned: ReplayedHooks,
  ): Promise<ReplayStartDecision> {
    return decisionOf(
      await this.hooks.before(
        run.value,
        until,
        planned.hooks.map(({ key, definition, removed }) => ({
          key,
          definition: definition?.fields ?? null,
          removed,
        })),
      ),
    );
  }
}
