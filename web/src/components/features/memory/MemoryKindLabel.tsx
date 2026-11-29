import { Mention } from '@/components/shared/Mention';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { KIND_DESCRIPTIONS, KIND_LABELS, type MemoryKind } from '@/lib/memory';

type MemoryKindLabelProps = {
  kind: MemoryKind;
  mention?: boolean;
};

export function MemoryKindLabel({
  kind,
  mention = false,
}: MemoryKindLabelProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span title={KIND_LABELS[kind]} />}>
        {mention ? <Mention>{KIND_LABELS[kind]}</Mention> : KIND_LABELS[kind]}
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        {KIND_DESCRIPTIONS[kind]}
      </TooltipContent>
    </Tooltip>
  );
}
