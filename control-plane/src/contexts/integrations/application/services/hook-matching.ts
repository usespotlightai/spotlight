import type {
  HookCondition,
  HookEventInstance,
  HookRuntimePort,
  ListeningHook,
} from '@integrations/application/ports/hook-runtime.port';

export const hookMatching = (
  runtime: HookRuntimePort,
  hook: ListeningHook,
  instance: HookEventInstance,
): HookCondition =>
  hook.written?.matches(
    {
      line: instance.task.line,
      stationKey: instance.task.stationKey,
      repositories: instance.task.repositories,
    },
    instance.event,
  )
    ? runtime.condition(hook, instance)
    : 'does-not-hold';
