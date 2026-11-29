import { Check, CircleDashed, X } from 'lucide-react';
import type { ReactNode } from 'react';

import { Tag } from '@/components/shared/Tag';
import { type AnswerVerdict, VERDICT_LABELS } from '@/lib/change-stack';

const ICONS = {
  right: <Check aria-hidden className="size-3" />,
  'partly-right': (
    <CircleDashed aria-hidden className="size-3 text-amber-600" />
  ),
  missed: <X aria-hidden className="size-3 text-destructive" />,
} satisfies Record<AnswerVerdict, ReactNode>;

export function QuestionVerdict({ verdict }: { verdict: AnswerVerdict }) {
  return (
    <Tag lead={ICONS[verdict]} size="compact">
      {VERDICT_LABELS[verdict]}
    </Tag>
  );
}
