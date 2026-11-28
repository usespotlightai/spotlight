import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export type HookTiming = 'before' | 'after';

interface HookEventTraits {
  readonly timing: HookTiming;
  readonly inRun: boolean;
  readonly aboutTool: boolean;
  readonly aboutChanges: boolean;
  readonly briefsTheRun: boolean;
}

const HOOK_EVENT_TRAITS = {
  'tool.using': {
    timing: 'before',
    inRun: true,
    aboutTool: true,
    aboutChanges: false,
    briefsTheRun: false,
  },
  'tool.used': {
    timing: 'after',
    inRun: true,
    aboutTool: true,
    aboutChanges: false,
    briefsTheRun: false,
  },
  'run.starting': {
    timing: 'before',
    inRun: true,
    aboutTool: false,
    aboutChanges: false,
    briefsTheRun: true,
  },
  'run.ended': {
    timing: 'after',
    inRun: true,
    aboutTool: false,
    aboutChanges: false,
    briefsTheRun: false,
  },
  'handover.submitting': {
    timing: 'before',
    inRun: true,
    aboutTool: false,
    aboutChanges: false,
    briefsTheRun: false,
  },
  'pull-request.opening': {
    timing: 'before',
    inRun: true,
    aboutTool: false,
    aboutChanges: true,
    briefsTheRun: false,
  },
  'pull-request.merged': {
    timing: 'after',
    inRun: false,
    aboutTool: false,
    aboutChanges: true,
    briefsTheRun: false,
  },
  'task.opened': {
    timing: 'after',
    inRun: false,
    aboutTool: false,
    aboutChanges: false,
    briefsTheRun: false,
  },
  'task.moved': {
    timing: 'after',
    inRun: false,
    aboutTool: false,
    aboutChanges: false,
    briefsTheRun: false,
  },
} as const satisfies Readonly<Record<string, HookEventTraits>>;

export type HookEventName = keyof typeof HOOK_EVENT_TRAITS;

export const HOOK_EVENTS: readonly HookEventName[] = Object.keys(
  HOOK_EVENT_TRAITS,
).filter((name): name is HookEventName => name in HOOK_EVENT_TRAITS);

const NAMES: ReadonlySet<string> = new Set(HOOK_EVENTS);

const isHookEvent = (name: string): name is HookEventName => NAMES.has(name);

export class HookEvent {
  private readonly kind = 'hook-event';

  private constructor(readonly name: HookEventName) {}

  static of(name: string): HookEvent {
    if (!isHookEvent(name)) {
      throw new InvalidIdentifierError(
        'hook event',
        `is one of ${HOOK_EVENTS.join(', ')}`,
      );
    }

    return new HookEvent(name);
  }

  get timing(): HookTiming {
    return HOOK_EVENT_TRAITS[this.name].timing;
  }

  get isBefore(): boolean {
    return this.timing === 'before';
  }

  get inRun(): boolean {
    return HOOK_EVENT_TRAITS[this.name].inRun;
  }

  get aboutTool(): boolean {
    return HOOK_EVENT_TRAITS[this.name].aboutTool;
  }

  get aboutChanges(): boolean {
    return HOOK_EVENT_TRAITS[this.name].aboutChanges;
  }

  get briefsTheRun(): boolean {
    return HOOK_EVENT_TRAITS[this.name].briefsTheRun;
  }

  get matchedAfterChanges(): boolean {
    return this.aboutChanges && !this.inRun;
  }

  equals(other: HookEvent): boolean {
    return other instanceof HookEvent && this.name === other.name;
  }

  toString(): string {
    return this.name;
  }
}
