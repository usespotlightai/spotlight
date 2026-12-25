import type { CausationPort } from '@integrations/application/ports/causation.port';
import type {
  HookEventInstance,
  HookRuntimePort,
} from '@integrations/application/ports/hook-runtime.port';
import type { RunAttemptsPort } from '@integrations/application/ports/run-attempts.port';
import type { TaskView } from '@integrations/application/ports/tasks-for-hooks.port';
import { hookMatching } from '@integrations/application/services/hook-matching';
import { HookFiring } from '@integrations/domain/aggregates/hook-firing.aggregate';
import type { HookFiringRepository } from '@integrations/domain/repositories/hook-firing.repository';
import { CauseLinks } from '@integrations/domain/services/cause-links';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import type { HookOccurrence } from '@integrations/domain/value-objects/hook-occurrence.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export class QueueHookFirings {
  constructor(
    private readonly runtime: HookRuntimePort,
    private readonly firings: HookFiringRepository,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly causation: CausationPort,
    private readonly logger: LoggerPort,
    private readonly telemetry: TelemetryPort,
    private readonly attempts: RunAttemptsPort,
  ) {}

  async queue(task: TaskView, occurred: HookOccurrence): Promise<number> {
    const at = this.clock.now();
    const instance: HookEventInstance = {
      on: occurred.on,
      occurrence: occurred.key,
      task,
      run: task.runId ? await this.attempts.currentOf(task.runId) : null,
      event: occurred.facts,
      at,
      firing: null,
    };
    const matchedAfterChanges = occurred.matchedAfterChanges;
    const change = CauseLinks.change({
      on: occurred.on,
      taskId: task.taskId,
      change: occurred.change,
      taskTitle: task.title,
    });
    const cause = this.causation.current().append(change);
    let fired = 0;

    for (const hook of await this.runtime.listening(task.teamId, occurred.on)) {
      if (nonEmpty(hook.broken)) {
        this.logger.warn(
          { hook: hook.key.value, reason: hook.broken },
          'A hook no longer reads as it was written',
        );
        continue;
      }

      const condition = matchedAfterChanges
        ? 'holds'
        : hookMatching(this.runtime, hook, instance);

      const unanswered = typeof condition === 'object';

      if (unanswered) {
        this.logger.warn(
          {
            hook: hook.key.value,
            taskId: task.taskId.value,
            reason: condition.unanswered,
          },
          'The condition of a hook had no answer, so its firing asks again',
        );
      }

      if (!unanswered && condition !== 'holds') {
        this.logger.debug(
          {
            workspaceId: task.workspaceId.value,
            teamId: task.teamId.value,
            taskId: task.taskId.value,
            runId: task.runId?.value,
            hook: hook.key.value,
            on: occurred.on,
          },
          'A hook did not match',
        );
        continue;
      }

      const queued = await this.firings.add(
        HookFiring.fire({
          id: HookFiringId.of(this.ids.generate()),
          hookId: hook.id,
          workspaceId: task.workspaceId,
          teamId: task.teamId,
          taskId: task.taskId,
          run: instance.run,
          stationKey: task.stationKey,
          on: occurred.on,
          occurrence: occurred.key,
          firedAt: at,
          event: occurred.facts,
          // The firing asks the condition itself, and says so where it has no answer again.
          matched: !matchedAfterChanges && !unanswered,
          cause,
          link: CauseLinks.hookFiring(hook, change),
        }),
      );

      if (queued) {
        fired += 1;
        this.telemetry.count('spotlight.hook_firings', {
          'spotlight.hook_firing.outcome': 'fired',
        });
      }
    }

    return fired;
  }
}
