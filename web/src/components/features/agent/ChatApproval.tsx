import { ApprovalCard } from '@/components/features/inbox/conversation/approval/ApprovalCard';
import { useDecideChatApproval } from '@/hooks/api/useDecideChatApproval';
import { useSession } from '@/hooks/api/useSession';
import type { ChatApproval as Approval } from '@/lib/chat';

type ChatApprovalProps = {
  teamId: string;
  chatId: string;
  position: number;
  approval: Approval;
};

export function ChatApproval({
  teamId,
  chatId,
  position,
  approval,
}: ChatApprovalProps) {
  const { data: session } = useSession();
  const decide = useDecideChatApproval();

  return (
    <ApprovalCard
      approval={approval}
      viewerId={session?.user.id ?? null}
      pending={decide.isPending}
      onDecide={(answer) => decide.mutate({ teamId, chatId, position, answer })}
    />
  );
}
