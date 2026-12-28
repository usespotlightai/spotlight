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
): HookCondition => {
  const { written } = hook;

  if (
    !written?.matches(
      {
        line: instance.task.line,
        stationKey: instance.task.stationKey,
        repositories: instance.task.repositories,
      },
      instance.event,
    )
  ) {
    return 'does-not-hold';
  }

  const condition = runtime.condition(hook, instance);

  return condition === 'does-not-hold' && written.mayHoldForMore(instance.event)
    ? 'holds'
    : condition;
};
