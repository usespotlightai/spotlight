import { Button } from '@/components/ui/button';

export function ThisWasWrong({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      This was wrong
    </Button>
  );
}
