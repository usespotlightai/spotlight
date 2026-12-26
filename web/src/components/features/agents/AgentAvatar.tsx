import { useMountedAvatar } from '@/hooks/useMountedAvatar';
import type { AgentLook, AgentMood } from '@/lib/agent-avatar';
import { cn } from '@/lib/utils';

type AgentAvatarProps = {
  look: AgentLook;
  mood?: AgentMood;
  // One picture that does not move, for older messages.
  still?: boolean;
  // Calmer, for a place beside what someone reads.
  small?: boolean;
  // Someone points at it.
  greeting?: boolean;
  className?: string;
};

export function AgentAvatar({
  look,
  mood = 'idle',
  still = false,
  small = false,
  greeting = false,
  className,
}: AgentAvatarProps) {
  const host = useMountedAvatar<HTMLSpanElement>({
    ...look,
    mood,
    still,
    small,
    greeting,
  });

  return (
    <span
      ref={host}
      aria-hidden
      data-slot="agent-avatar"
      data-mood={mood}
      className={cn('block size-5 shrink-0', className)}
    />
  );
}
