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
  const isInDoubt = condition === 'failed' || condition === 'neither';

  if (isInDoubt ? written.isAskedInDoubt : condition !== 'does-not-hold') {
    return condition;
  }

  return written.mayHoldForMore(instance.event) &&
    !runtime.isFalseForAnyPaths(hook, instance)
    ? 'holds'
    : 'does-not-hold';
};
