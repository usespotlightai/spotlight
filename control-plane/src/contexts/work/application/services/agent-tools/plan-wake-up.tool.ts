import type { RoutinePlaceView } from '@agents/application/contracts/wake-up.contract';
import type {
  RoutineSchedule,
  RoutinesPort,
  RoutineView,
} from '@agents/application/ports/routines.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  ChatToolDeclaration,
  ChatToolExtensionContext,
} from '@work/application/ports/chat-tool-extensions.port';
import { Moment } from '@work/application/rendering/moment';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textIn,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

const whenOf = (plan: RoutineView): string => {
  if ('at' in plan.schedule) {
    return `once at ${plan.schedule.at.toISOString()}`;
  }

  return 'cron' in plan.schedule
    ? `${plan.schedule.cron} (${plan.timezone})`
    : `when ${plan.schedule.on} happens`;
};

const shownAs = (plan: RoutineView): JsonValue => ({
  id: plan.id,
  title: plan.title,
  when: whenOf(plan),
  state: plan.state,
});

// The agent plans its own time: follow-ups, and routines that come back.
export class PlanWakeUpTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'plan-wake-up',
    description:
      'Plan when you wake up by yourself, once or again and again, or change or cancel such a plan. You wake up with your instruction in this conversation if it is private, and in your main chat otherwise.',
    inputs: [
      textInput('title', 'What it is about, in a few words. People see it'),
      textInput(
        'instruction',
        'What you must do then, with all you need to know',
        {
          stdin: true,
        },
      ),
      textInput(
        'at',
        'When to wake up once, with the offset of the zone, as in 2026-12-28T09:00:00+01:00',
      ),
      textInput(
        'cron',
        'When to wake up again and again, as five cron fields, at least 15 minutes apart, as in 0 9 * * 1-5',
      ),
      textInput(
        'timezone',
        'The time zone of --cron, as in Europe/Luxembourg. Without it, the zone of the person who wrote last',
      ),
      textInput('change', 'The id of the plan to change'),
      textInput('cancel', 'The id of the plan to cancel'),
    ],
  };

  constructor(
    private readonly routines: RoutinesPort,
    private readonly chats: ChatRepository,
    private readonly clock: ClockPort,
  ) {
    super();
  }

  protected override async briefed(
    agentId: string,
    context: ChatToolExtensionContext,
  ): Promise<string> {
    const chat = await this.chats.find(ChatId.of(context.chatId));
    const plans = await this.routines.ofAgent(
      AgentId.of(agentId),
      readerOf(chat),
    );
    const zone = chat?.timeZone ?? 'UTC';
    const running = plans.filter((plan) => plan.state !== 'finished');

    return [
      '## Your plans',
      `Each message says when it came. The times that people say are in ${zone}. Count from the latest message, not from the clock of the sandbox.`,
      'When somebody asks you to do something later or again and again, or when you want to look at something again yourself, plan it. Then say when you will do it.',
      '```\nspotlight tools call plan-wake-up --title "…" --at <time> < instruction.md\nspotlight tools call plan-wake-up --title "…" --cron "0 9 * * 1-5" < instruction.md\nspotlight tools call plan-wake-up --cancel <id>\n```',
      running.length === 0
        ? 'You have no plans now.'
        : `You have these plans now:\n${running.map((plan) => `- ${plan.id}: ${plan.title}, ${whenOf(plan)}`).join('\n')}`,
      'When a person cancelled something, do not plan or start it again unless somebody asks.',
    ].join('\n\n');
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const agentId = AgentId.of(context.agentId);
    const by = { kind: 'agent' as const, runId: RunId.of(context.runId) };
    const cancel = textIn(inputs, 'cancel');
    const chat = await this.chats.find(ChatId.of(context.chatId));
    const viewer = readerOf(chat);

    if (cancel !== null) {
      if (
        !(await this.routines.cancel({
          agentId,
          routineId: cancel,
          viewer,
          by,
        }))
      ) {
        throw this.refused(`found no plan ${cancel}`);
      }

      return { cancelled: cancel };
    }

    const timezone = textIn(inputs, 'timezone') ?? chat?.timeZone ?? null;
    const schedule = this.scheduleIn(inputs, chat?.timeZone ?? 'UTC');
    const change = textIn(inputs, 'change');

    if (change !== null) {
      const title = textIn(inputs, 'title');
      const instruction = textIn(inputs, 'instruction');
      const changed = await this.routines.change({
        agentId,
        routineId: change,
        viewer,
        ...(title !== null && { title }),
        ...(instruction !== null && { instruction }),
        ...(schedule && { schedule }),
        ...(schedule && timezone !== null && { timezone }),
        by,
      });

      if (!changed) {
        throw this.refused(`found no plan ${change}`);
      }

      return shownAs(changed);
    }

    if (!schedule) {
      throw this.refused('needs --at or --cron');
    }

    return shownAs(
      await this.routines.plan({
        agentId,
        place: placeOf(chat),
        title: this.required(inputs, 'title'),
        instruction: this.required(inputs, 'instruction'),
        schedule,
        timezone,
        by,
      }),
    );
  }

  private scheduleIn(
    inputs: AgentToolInputs,
    chatZone: string,
  ): RoutineSchedule | null {
    const at = textIn(inputs, 'at');
    const cron = textIn(inputs, 'cron');

    if (at !== null && cron !== null) {
      throw this.refused('takes --at or --cron, not both');
    }

    if (at === null) {
      return cron === null ? null : { cron };
    }

    const time = new Date(at);

    if (!/(?:Z|[+-]\d{2}:?\d{2})$/.test(at) || Number.isNaN(time.getTime())) {
      throw this.refused(
        'needs a time with its offset as --at, as in 2026-12-28T09:00:00+01:00',
      );
    }

    if (time <= this.clock.now()) {
      throw this.refused(
        `needs a time in the future as --at. It is now ${Moment.in(chatZone, this.clock.now())}`,
      );
    }

    return { at: time };
  }
}

// The person of a private chat. A shared one, also a thread that somebody started, knows only the plans of the team.
const readerOf = (chat: Chat | null): UserId | null =>
  chat && !chat.scope.isShared ? chat.startedBy : null;

// What a private chat plans stays in it. A thread plans for the main chat.
const placeOf = (chat: Chat | null): RoutinePlaceView =>
  chat && !chat.scope.isShared && chat.startedBy
    ? {
        kind: 'private',
        chatId: chat.id.value,
        personId: chat.startedBy.value,
      }
    : { kind: 'main' };
