import { CopyBlock } from '@/components/shared/CopyBlock';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

type TokenCreatedProps = {
  name: string;
  token: string;
  onDone: () => void;
};

export function TokenCreated({ name, token, onDone }: TokenCreatedProps) {
  return (
    <section
      aria-label={t('tokens.tokenCreated.theNameToken', { name })}
      className="flex flex-col gap-3 rounded-xl border-[0.5px] border-border bg-card p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 className="font-medium text-foreground text-sm">
          {t('tokens.tokenCreated.copyTheNameTokenNow', { name })}
        </h2>
        <p className="text-muted-foreground text-xs">
          {t('tokens.tokenCreated.spotlightShowsThisTokenOnly')}
        </p>
      </div>

      <CopyBlock
        text={token}
        label={t('tokens.tokenCreated.copyToken')}
        focused
      />

      <Button className="self-end" onClick={onDone}>
        {t('tokens.tokenCreated.iveCopiedIt')}
      </Button>
    </section>
  );
}
