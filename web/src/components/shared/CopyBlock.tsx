import { CodeBlock } from '@/components/shared/CodeBlock';
import { CopyIcon } from '@/components/shared/CopyIcon';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useCopied } from '@/hooks/useCopied';
import { t } from '@/lib/i18n';

const focusOnMount = (button: HTMLButtonElement | null) => {
  button?.focus();
};

type CopyBlockProps = {
  text: string;
  label: string;
  focused?: boolean;
  onCopy?: () => void;
};

export function CopyBlock({ text, label, focused, onCopy }: CopyBlockProps) {
  const { copied, copy } = useCopied();

  return (
    <CodeBlock
      command={text}
      className="pr-1"
      trailing={
        <Tooltip>
          <TooltipTrigger
            iconOnly
            render={
              <Button
                ref={focused ? focusOnMount : undefined}
                variant="ghost"
                size="icon-sm"
                aria-label={copied ? t('shared.copyBlock.copied') : label}
                className="m-1.5 text-muted-foreground"
                onClick={() => {
                  void copy(text);
                  onCopy?.();
                }}
              />
            }
          >
            <CopyIcon copied={copied} />
          </TooltipTrigger>
          <TooltipContent>
            {copied ? t('shared.copyBlock.copied') : label}
          </TooltipContent>
        </Tooltip>
      }
    />
  );
}
