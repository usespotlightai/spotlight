import type { ReplayStartDecision } from '@replays/application/ports/replay-start-hooks.port';
import type { PlannedStartHooks } from '@replays/application/services/planned-start-hooks.service';
import {
  REPLAYS_OWNER,
  ReplaysRequester,
} from '@replays/domain/value-objects/replays-requester.vo';
import type {
  RunStartGate,
  StartDecision,
  StartingRun,
} from '@runs/application/ports/run-start-gates.port';

const ALLOWED: StartDecision = {
  kind: 'allowed',
  sections: [],
  skipped: null,
};

const startDecisionOf = (decision: ReplayStartDecision): StartDecision =>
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

export class ReplayRunStartGate implements RunStartGate {
  readonly owner = REPLAYS_OWNER;

  constructor(private readonly hooks: PlannedStartHooks) {}

  async mayStart(run: StartingRun, until: Date): Promise<StartDecision> {
    return ReplaysRequester.decode(run.requester)?.isReplay
      ? startDecisionOf(await this.hooks.before(run.runId, until))
      : ALLOWED;
  }
}
