import { DecisionButton } from '@/components/shared/DecisionButton';
import { useCopied } from '@/hooks/useCopied';

type MemoryCopyButtonProps = {
  text: string;
  label: string;
  primary?: boolean;
  children: string;
};

export function MemoryCopyButton({
  text,
  label,
  primary = false,
  children,
}: MemoryCopyButtonProps) {
  const { copied, copy } = useCopied();

  return (
    <DecisionButton
      variant={primary ? 'default' : 'outline'}
      aria-label={copied ? 'Copied' : label}
      onClick={() => void copy(text)}
    >
      {copied ? 'Copied' : children}
    </DecisionButton>
  );
}
