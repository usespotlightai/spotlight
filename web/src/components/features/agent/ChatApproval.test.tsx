import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ChatApproval } from '@/components/features/agent/ChatApproval';
import type { ChatApproval as Approval } from '@/lib/chat';
import { partial } from '@/test/partial';

vi.mock('@/hooks/api/useSession', () => ({ useSession: () => ({}) }));
vi.mock('@/hooks/api/useDecideChatApproval', () => ({
  useDecideChatApproval: () => ({
    isPending: false,
    mutate: vi.fn(),
    error: new Error('This chat changed. Try again.'),
  }),
}));

vi.mock(
  '@/components/features/inbox/conversation/approval/ApprovalCard',
  () => ({ ApprovalCard: () => <div>Approve this request?</div> }),
);

describe('ChatApproval', () => {
  it('says why a decision was not taken', () => {
    render(
      <ChatApproval
        teamId="team_1"
        chatId="chat_1"
        position={8}
        approval={partial<Approval>({})}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This chat changed. Try again.',
    );
    expect(screen.getByText('Approve this request?')).toBeVisible();
  });
});
