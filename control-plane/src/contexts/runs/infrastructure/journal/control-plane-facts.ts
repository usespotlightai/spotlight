import type {
  ControlPlaneEntry,
  ControlPlaneFacts,
  UnreadableFacts,
} from '@runs/application/ports/run-journal.port';
import { controlPlaneEntryText } from '@runs/application/rendering/journal-entry.text';
import {
  HOOK_BRIEFED,
  HOOK_CALLED,
  HOOK_UNBRIEFED,
  isControlPlaneType,
  PROVISION_FAILED,
  RUN_PAUSED,
  RUNNER_UPDATED,
  TOOL_METERED,
} from '@runs/domain/value-objects/journal-entry-type';
import { decoded } from '@runs/infrastructure/journal/journalled';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  isModelCost,
  type ModelCost,
} from '@shared-kernel/domain/value-objects/model-usage.vo';

const encoded = (value: object): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64');

export const encodedFacts = (entry: ControlPlaneEntry): string => {
  switch (entry.type) {
    case HOOK_CALLED:
      return encoded({
        ...entry.call,
        startedAt: entry.call.startedAt.toISOString(),
      });
    case PROVISION_FAILED:
      return encoded({ failure: entry.failure, detail: entry.detail });
    case RUN_PAUSED:
      return encoded({ resumesAtOnce: entry.resumesAtOnce });
    case TOOL_METERED:
      return encoded(entry.call);
    case HOOK_BRIEFED:
      return encoded({ hook: entry.hook, text: entry.text });
    case HOOK_UNBRIEFED:
      return encoded({ hook: entry.hook });
    case RUNNER_UPDATED:
      return encoded({});
  }
};

type Stored = Readonly<Record<string, unknown>>;

const isStored = (value: unknown): value is Stored =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const storedOf = (data: string | null): Stored | null => {
  if (!nonEmpty(data)) {
    return null;
  }

  try {
    const value: unknown = JSON.parse(decoded(data));

    return isStored(value) ? value : null;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }

    throw error;
  }
};

const text = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

const hookCalledOf = (stored: Stored): ControlPlaneFacts | null => {
  const hook = text(stored.hook);
  const step = text(stored.step);
  const target = text(stored.target);
  const startedAt = text(stored.startedAt);

  if (
    hook === null ||
    step === null ||
    target === null ||
    startedAt === null ||
    (stored.kind !== 'call' && stored.kind !== 'request') ||
    typeof stored.attempt !== 'number' ||
    typeof stored.failed !== 'boolean' ||
    typeof stored.ms !== 'number' ||
    (stored.status !== null && typeof stored.status !== 'number')
  ) {
    return null;
  }

  return {
    type: HOOK_CALLED,
    call: {
      attempt: stored.attempt,
      hook,
      step,
      kind: stored.kind,
      target,
      request: stored.request,
      response: stored.response,
      status: stored.status,
      failed: stored.failed,
      startedAt: new Date(startedAt),
      ms: stored.ms,
      note: text(stored.note),
    },
  };
};

const isCount = (value: unknown): value is number | null =>
  value === null ||
  (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);

const costOf = (value: unknown): ModelCost | null | undefined => {
  if (value === null) {
    return null;
  }
  if (!isStored(value)) {
    return undefined;
  }

  const { amount, currency } = value;

  return typeof amount === 'number' &&
    typeof currency === 'string' &&
    isModelCost({ amount, currency })
    ? { amount, currency }
    : undefined;
};

const toolMeteredOf = (stored: Stored): ControlPlaneFacts | null => {
  const tool = text(stored.tool);
  const integration = text(stored.integration);
  const cost = costOf(stored.cost);
  const { inputTokens, outputTokens } = stored;

  if (
    tool === null ||
    integration === null ||
    cost === undefined ||
    typeof stored.attempt !== 'number' ||
    (stored.hook !== null && typeof stored.hook !== 'string') ||
    (stored.model !== null && typeof stored.model !== 'string') ||
    !isCount(inputTokens) ||
    !isCount(outputTokens)
  ) {
    return null;
  }

  return {
    type: TOOL_METERED,
    call: {
      attempt: stored.attempt,
      tool,
      integration,
      hook: stored.hook,
      model: stored.model,
      inputTokens,
      outputTokens,
      cost,
    },
  };
};

const readFacts = (type: string, stored: Stored): ControlPlaneFacts | null => {
  switch (type) {
    case HOOK_CALLED:
      return hookCalledOf(stored);
    case PROVISION_FAILED: {
      const failure = text(stored.failure);
      const detail = text(stored.detail);

      return failure === null || detail === null
        ? null
        : { type: PROVISION_FAILED, failure, detail };
    }
    case RUN_PAUSED:
      return typeof stored.resumesAtOnce === 'boolean'
        ? { type: RUN_PAUSED, resumesAtOnce: stored.resumesAtOnce }
        : null;
    case TOOL_METERED:
      return toolMeteredOf(stored);
    case HOOK_BRIEFED: {
      const hook = text(stored.hook);
      const brief = text(stored.text);

      return hook === null || brief === null
        ? null
        : { type: HOOK_BRIEFED, hook, text: brief };
    }
    case HOOK_UNBRIEFED: {
      const hook = text(stored.hook);

      return hook === null ? null : { type: HOOK_UNBRIEFED, hook };
    }
    case RUNNER_UPDATED:
      return { type: RUNNER_UPDATED };
    default:
      return null;
  }
};

export const controlPlaneFactsOf = (entry: {
  readonly type: string;
  readonly data: string | null;
}): ControlPlaneFacts | UnreadableFacts => {
  const stored = storedOf(entry.data);
  const facts = stored && readFacts(entry.type, stored);

  return facts ?? { type: 'unreadable', entryType: entry.type };
};

export const journalEntryText = (entry: {
  readonly type: string;
  readonly message: string | null;
  readonly data: string | null;
}): string | undefined =>
  entry.message ??
  (isControlPlaneType(entry.type)
    ? controlPlaneEntryText(controlPlaneFactsOf(entry))
    : undefined);
