import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router';

import { Button } from '@/components/ui/button';
import { WRITE_PARAM } from '@/lib/memory';

export function WriteMemoryButton({ compact = true }: { compact?: boolean }) {
  const [, setParams] = useSearchParams();
  const write = () =>
    setParams(
      (was) => {
        const next = new URLSearchParams(was);
        next.set(WRITE_PARAM, '1');
        return next;
      },
      { replace: true },
    );

  if (!compact) {
    return (
      <Button variant="outline" onClick={write}>
        <Plus aria-hidden />
        Write a memory
      </Button>
    );
  }

  return (
    <>
      <Button
        variant="outline"
        size="icon-md"
        aria-label="Write a memory"
        className="@md/pane:hidden"
        onClick={write}
      >
        <Plus aria-hidden />
      </Button>
      <Button
        variant="outline"
        className="hidden @md/pane:inline-flex"
        onClick={write}
      >
        <Plus aria-hidden />
        Write a memory
      </Button>
    </>
  );
}
