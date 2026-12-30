import type {
  WakeUpCauseView,
  WakeUpPlaceView,
} from '@agents/application/contracts/wake-up.contract';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import { placeOfTasksFrom } from '@work/application/services/place-of-tasks';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';

interface GoalNewsItem {
  // Whether a person decided on the goal, or its work went on.
  readonly kind: Extract<
    WakeUpCauseView['kind'],
    'goal-decided' | 'task-ended'
  >;
  // Names the occurrence, so the same one wakes the agent only once.
  readonly occurrence: string;
  readonly subject: string;
  readonly instruction: string;
}

// Wakes the agent of a goal where it works on it.
export class GoalNews {
  constructor(
    private readonly chats: Pick<ChatRepository, 'find'>,
    private readonly wakeUps: Pick<WakeUpsPort, 'request'>,
  ) {}

  async tell(goal: Goal, news: GoalNewsItem): Promise<void> {
    await this.wakeUps.request({
      agentId: goal.agent,
      place: await this.placeOf(goal),
      cause: {
        kind: news.kind,
        key: `goal:${goal.id.value}:${news.occurrence}`,
        subject: news.subject,
        instruction: `Goal ${goal.id.value}: ${news.instruction}`,
      },
    });
  }

  private async placeOf(goal: Goal): Promise<WakeUpPlaceView> {
    const chat = await this.chats.find(goal.chatId);

    return (chat && placeOfTasksFrom(chat)) ?? { kind: 'main' };
  }
}
