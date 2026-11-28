import {
  type RunStartGate,
  type RunStartGatesPort,
  type StartDecision,
  StartGateUnavailableError,
} from '@runs/application/ports/run-start-gates.port';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { BriefingSection } from '@runs/domain/value-objects/run-briefing.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

const ATTEMPTS = 3;

const PAST_THE_POLL_MS = 5_000;

const MAX_GATE_MS = 12_000;

export type RunStart =
  | { readonly kind: 'starts'; readonly run: Run }
  | { readonly kind: 'denied' }
  | { readonly kind: 'requeued' }
  | { readonly kind: 'lost' };

export class ClaimGate implements RunStartGatesPort {
  private readonly gates = new Map<string, RunStartGate>();

  constructor(
    private readonly runs: RunRepository,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  register(gate: RunStartGate): void {
    this.gates.set(gate.owner, gate);
  }

  async mayStart(
    run: Run,
    runner: RunnerId,
    pollUntil: Date,
  ): Promise<RunStart> {
    const decision = await this.decisionOn(run, pollUntil);

    if (decision.kind === 'allowed') {
      const now = this.clock.now();
      const briefing = {
        sections: decision.sections.map(({ hook, text }) =>
          BriefingSection.of(hook, text),
        ),
        skipped: decision.skipped,
      };

      if (run.briefedBy(runner, briefing, now) === run) {
        return { kind: 'starts', run };
      }

      const briefed = await this.revised(run, runner, (current) =>
        current.briefedBy(runner, briefing, now),
      );

      return briefed ? { kind: 'starts', run: briefed } : { kind: 'lost' };
    }

    if (decision.kind === 'denied') {
      await this.revised(run, runner, (current) =>
        current.deniedStart(runner, decision.reason, this.clock.now()),
      );
      return { kind: 'denied' };
    }

    await this.revised(run, runner, (current) =>
      current.requeue(runner, this.clock.now(), decision.because),
    );
    return { kind: 'requeued' };
  }

  private async decisionOn(run: Run, pollUntil: Date): Promise<StartDecision> {
    if (!run.policy.gated) {
      return { kind: 'allowed', sections: [], skipped: null };
    }

    const requester = run.requester;
    const gate = this.gates.get(requester.owner.value);

    if (!gate) {
      this.logger.error(
        { runId: run.id.value, owner: requester.owner.value },
        'No start gate answers for the owner of a gated run, so it was requeued',
      );

      return {
        kind: 'retry',
        because: `no start gate for ${requester.owner.value}`,
      };
    }

    try {
      return await gate.mayStart(
        {
          runId: run.id,
          workspaceId: run.workspaceId,
          requester: requester.parts,
        },
        this.gateUntil(pollUntil),
      );
    } catch (error) {
      if (!(error instanceof StartGateUnavailableError)) {
        throw error;
      }

      this.logger.error(
        {
          runId: run.id.value,
          owner: requester.owner.value,
          error: error.because,
        },
        'The start gate failed before a run started, so it was requeued to be claimed again',
      );

      return { kind: 'retry', because: error.because };
    }
  }

  private gateUntil(pollUntil: Date): Date {
    return new Date(
      Math.min(
        pollUntil.getTime() + PAST_THE_POLL_MS,
        this.clock.now().getTime() + MAX_GATE_MS,
      ),
    );
  }

  private async revised(
    run: Run,
    runner: RunnerId,
    change: (current: Run) => Run,
  ): Promise<Run | null> {
    for (let attempt = 1; ; attempt++) {
      const found = await this.runs.findById(run.id);

      if (!found || found.hasEnded || !found.wasClaimedBy(runner)) {
        return null;
      }

      try {
        const changed = change(found);

        await this.runs.save(changed);
        return changed;
      } catch (error) {
        if (
          !(error instanceof RunVersionConflictError) ||
          attempt >= ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }
}
