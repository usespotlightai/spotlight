import { useEffect } from 'react';
import { useSearchParams } from 'react-router';

import { useClearedParam } from '@/hooks/useClearedParam';
import { nonEmpty } from '@/lib/non-empty';
import { formatSlackProblem } from '@/lib/slack-return';
import { toast } from '@/lib/toast';

/** Says why Slack was not connected, to someone who comes back from there. */
export function useSlackReturn(): void {
  const [params] = useSearchParams();
  const result = params.get('slack');

  useEffect(() => {
    const problem = nonEmpty(result) ? formatSlackProblem(result) : null;

    if (problem !== null) {
      toast.add({ id: 'slack-return', type: 'error', title: problem });
    }
  }, [result]);

  useClearedParam('slack');
}
