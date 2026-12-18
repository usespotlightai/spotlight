import { githubUnansweredFetch } from '@runs/application/contracts/github-unanswered-fetch.contract';
import { runOutcomeText } from '@runs/application/rendering/run-outcome.text';
import type { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import type { RunEnded } from '@runs/domain/events/run-ended.event';
import type { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import type { RunResumed } from '@runs/domain/events/run-resumed.event';
import type { RunStartHooksSkipped } from '@runs/domain/events/run-start-hooks-skipped.event';
import type { RunSuspended } from '@runs/domain/events/run-suspended.event';
import type { RunUsageRecorded } from '@runs/domain/events/run-usage-recorded.event';
import type { Money } from '@runs/domain/value-objects/money.vo';
import { RunSpend } from '@runs/domain/value-objects/run-spend.vo';
import type { MeasuredRunUsage } from '@runs/domain/value-objects/run-usage.vo';
import {
  RUN_ENDED,
  type RunEndedByPublished,
  type RunEndedIntegrationEvent,
  type RunOutcomePublished,
} from '@shared-kernel/application/integration-events/run-ended.integration-event';
import {
  RUN_RESUMED,
  type RunResumedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-resumed.integration-event';
import {
  RUN_START_HOOKS_SKIPPED,
  type RunStartHooksSkippedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-start-hooks-skipped.integration-event';
import {
  RUN_SUSPENDED,
  type RunSuspendedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-suspended.integration-event';
import {
  type MeasuredUsagePublished,
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import { mapping } from '@shared-kernel/application/ports/integration-event-mapper.port';

const costOf = (
  money: Money | null,
): { readonly amount: number; readonly currency: string } | null =>
  money && { amount: money.amount, currency: money.currency };

interface Ending {
  readonly endedBy: RunEndedByPublished;
  readonly outcome: RunOutcomePublished;
  readonly failure: string | null;
  readonly exitCode: number | null;
  readonly message: string | null;
  readonly githubUnanswered: boolean;
  readonly stopped: boolean;
  readonly handsOver: boolean;
  readonly reported: boolean;
  readonly report: RunEndedIntegrationEvent['report'];
  readonly session: string | null;
  readonly claimedBy: string | null;
  readonly expiredLeases: number;
}

const NOT_REPORTED = {
  exitCode: null,
  message: null,
  githubUnanswered: false,
  stopped: false,
  handsOver: false,
  reported: false,
  report: null,
  session: null,
  claimedBy: null,
  expiredLeases: 0,
} as const;

const requestedRunEnded = (
  event: RunEnded | RunExhausted | RunCancelled,
  ending: Ending,
): RunEndedIntegrationEvent => ({
  kind: RUN_ENDED,
  runId: event.runId.value,
  workspaceId: event.workspaceId.value,
  requester: event.requester.parts,
  attempt: event.attempt.number,
  endedBy: ending.endedBy,
  outcome: ending.outcome,
  failure: ending.failure,
  exitCode: ending.exitCode,
  message: ending.message,
  githubUnanswered: ending.githubUnanswered,
  stopped: ending.stopped,
  started: event.started,
  askedAPerson: event.asked,
  handsOver: ending.handsOver,
  reported: ending.reported,
  report: ending.report,
  session: ending.session,
  claimedBy: ending.claimedBy,
  expiredLeases: ending.expiredLeases,
  endedAt: event.endedAt.toISOString(),
});

const measuredUsageOf = (usage: MeasuredRunUsage): MeasuredUsagePublished => ({
  known: true,
  ms: usage.ms,
  steps: usage.steps,
  errors: usage.errors,
  changedLines: usage.changedLines,
  contextTokens: usage.contextTokens,
  contextWindow: usage.contextWindow,
  contextOverflowed: usage.contextOverflowed,
  harnessCost: usage.harnessCost?.amount ?? null,
  harnessCurrency: usage.harnessCost?.currency ?? null,
  spentCosts: usage.spentCosts.map((each) => ({
    amount: each.amount,
    currency: each.currency,
  })),
  unpricedCalls: usage.unpricedCalls,
  inputTokens: usage.tokens.input,
  outputTokens: usage.tokens.output,
  cacheReadTokens: usage.tokens.cacheRead,
  cacheWriteTokens: usage.tokens.cacheWrite,
  servers: usage.tools.servers.map((each) => ({
    server: each.server,
    calls: each.calls,
    failed: each.failed,
    latency: [...each.latency.counts],
    lastCallFailed: each.lastCallFailed,
  })),
  skillsRead: [...usage.tools.skills],
  metered: {
    calls: usage.metered.calls,
    inputTokens: usage.metered.inputTokens,
    outputTokens: usage.metered.outputTokens,
    cost: costOf(
      RunSpend.of({ harness: usage.harnessCost, metered: usage.metered })
        .meteredCost,
    ),
  },
});

export const RUNS_EVENT_MAPPERS = [
  mapping<RunEnded>('run.ended', (event) =>
    requestedRunEnded(event, {
      endedBy: event.endedBy,
      outcome: event.outcome.failed ? 'failed' : 'completed',
      failure: event.outcome.failure?.code ?? null,
      exitCode: event.outcome.exitCode.value,
      message: runOutcomeText(event.outcome),
      githubUnanswered: githubUnansweredFetch(event.outcome),
      stopped: event.outcome.stopped,
      handsOver: event.outcome.handsOver,
      reported: event.reported,
      report: event.handover
        ? {
            next: event.handover.next || null,
            note: event.handover.note || null,
            suggest: event.handover.suggest || null,
            files: event.handover.attachments.map((each) => ({
              id: each.id,
              name: each.name,
              contentType: each.contentType,
              size: each.size,
            })),
          }
        : null,
      session: event.session?.value ?? null,
      claimedBy: event.claimedBy?.value ?? null,
      expiredLeases: 0,
    }),
  ),
  mapping<RunExhausted>('run.exhausted', (event) =>
    requestedRunEnded(event, {
      ...NOT_REPORTED,
      endedBy: 'exhaustion',
      outcome: 'exhausted',
      failure: event.failure,
      expiredLeases: event.expiredLeases,
    }),
  ),
  mapping<RunCancelled>('run.cancelled', (event) =>
    requestedRunEnded(event, {
      ...NOT_REPORTED,
      endedBy: 'cancellation',
      outcome: 'cancelled',
      // A run cancelled while it waited to try again after its own time-out still names that failure, so no one reads it as an outside stop.
      failure: event.endedInItsWork ?? null,
    }),
  ),
  mapping<RunSuspended>(
    'run.suspended',
    (event): RunSuspendedIntegrationEvent => ({
      kind: RUN_SUSPENDED,
      runId: event.runId.value,
      workspaceId: event.workspaceId.value,
      requester: event.requester.parts,
      attempt: event.attempt.number,
      at: event.at.toISOString(),
    }),
  ),
  mapping<RunResumed>('run.resumed', (event): RunResumedIntegrationEvent => ({
    kind: RUN_RESUMED,
    runId: event.runId.value,
    workspaceId: event.workspaceId.value,
  })),
  mapping<RunUsageRecorded>(
    'run.usage-recorded',
    (event): RunUsageRecordedIntegrationEvent => ({
      kind: RUN_USAGE_RECORDED,
      runId: event.runId.value,
      workspaceId: event.workspaceId.value,
      requester: {
        owner: event.requester.owner.value,
        kind: event.requester.kind,
        id: event.requester.id,
        token: event.requester.token,
        team: event.requester.team?.value ?? null,
      },
      listed: event.listed,
      attempt: event.attempt.number,
      usage: event.usage.known
        ? measuredUsageOf(event.usage)
        : { known: false, reason: event.usage.reason },
    }),
  ),
  mapping<RunStartHooksSkipped>(
    'run.start-hooks-skipped',
    (event): RunStartHooksSkippedIntegrationEvent => ({
      kind: RUN_START_HOOKS_SKIPPED,
      runId: event.runId.value,
      workspaceId: event.workspaceId.value,
      requester: event.requester.parts,
      attempt: event.attempt.number,
      at: event.at.toISOString(),
      skipped: event.skipped.map(({ hook, because }) => ({ hook, because })),
    }),
  ),
];
