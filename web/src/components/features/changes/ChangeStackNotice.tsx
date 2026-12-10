import { CircleDashed, Layers, TriangleAlert } from 'lucide-react';

import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { ButtonLink } from '@/components/ui/button-link';
import type { ChangeStack } from '@/lib/change-stack';

export interface StackNoticeBack {
  readonly to: string;
  readonly label: string;
}

type ChangeStackNoticeProps = {
  stack: ChangeStack | null;
  back: StackNoticeBack | null;
};

export function ChangeStackNotice({
  stack,
  back: target,
}: ChangeStackNoticeProps) {
  const back = target && (
    <ButtonLink to={target.to} variant="outline">
      {target.label}
    </ButtonLink>
  );

  if (stack?.state === 'generating' && stack.waiting !== null) {
    return (
      <Notice>
        <EmptyState icon={CircleDashed} title="Change stack on hold">
          {stack.waiting}
        </EmptyState>
      </Notice>
    );
  }

  if (stack?.state === 'generating') {
    const hunks = stack.files.reduce(
      (total, file) => total + file.hunks.length,
      0,
    );

    return (
      <Notice>
        <EmptyState icon={CircleDashed} title="Generating the change stack">
          Grouping {hunks} {hunks === 1 ? 'hunk' : 'hunks'} across{' '}
          {stack.files.length} {stack.files.length === 1 ? 'file' : 'files'}{' '}
          into review order.
        </EmptyState>
      </Notice>
    );
  }

  if (stack?.state === 'failed') {
    return (
      <Notice>
        <EmptyState
          icon={TriangleAlert}
          title="Sorry, the change stack couldn’t be generated"
          action={back}
        >
          {stack.failure ?? 'Generation stopped before it finished.'}
        </EmptyState>
      </Notice>
    );
  }

  return (
    <Notice>
      <EmptyState icon={Layers} title="No change stack yet" action={back}>
        A stack appears here when a run finishes at a station that generates
        change stacks.
      </EmptyState>
    </Notice>
  );
}
