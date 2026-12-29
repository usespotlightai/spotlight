import type { InboxNoticeResponseDto } from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { PLATFORM_ID } from '@/mocks/world';
import type { InboxEntry } from '@/mocks/world/inbox';
import { inboxStore } from '@/mocks/world/inbox-store';

export const ASKED_NOTICE_ID = 'notice_juno_asks';
export const NAME_AGENT_NOTICE_ID = 'notice_name_agent';

const notice = (
  over: Pick<
    InboxNoticeResponseDto,
    'id' | 'form' | 'headline' | 'points' | 'link' | 'linkLabel'
  >,
): InboxEntry => ({
  kind: 'notice',
  teamId: PLATFORM_ID,
  externalLink: null,
  askedAt: hoursAgo(0.5),
  unread: true,
  resolved: false,
  ...over,
});

export const withAgentNotices = (): void => {
  inboxStore().entries.unshift(
    notice({
      id: ASKED_NOTICE_ID,
      form: 'asked',
      headline: 'Juno asks you',
      points: [
        'The nightly build failed twice on the same test. Should I open a task for it, or do you already know about it?',
      ],
      link: 'agents/juno',
      linkLabel: 'Reply',
    }),
    notice({
      id: NAME_AGENT_NOTICE_ID,
      form: 'name-agent',
      headline: 'Name your team’s agent',
      points: [
        'It works with everyone on your team. The chats you have now stay private.',
      ],
      link: 'agents',
      linkLabel: 'Name agent',
    }),
  );
};
