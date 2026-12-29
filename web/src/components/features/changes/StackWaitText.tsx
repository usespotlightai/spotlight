import { useHarnesses } from '@/hooks/api/useHarnesses';
import { type StackWait, stackWaitWordsOf } from '@/lib/stack-wait';

export function StackWaitText({ wait }: { wait: StackWait }) {
  const { data: harnesses } = useHarnesses();

  return stackWaitWordsOf(wait, harnesses);
}
