import { Button } from '@/components/ui/button';
import { useDecideDevice } from '@/hooks/api/useDecideDevice';
import { shownUserCode } from '@/lib/device';
import { t } from '@/lib/i18n';

type DecideDeviceProps = {
  userCode: string;
};

export function DecideDevice({ userCode }: DecideDeviceProps) {
  const decide = useDecideDevice(userCode);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-center font-medium text-2xl text-foreground tracking-widest">
        {shownUserCode(userCode)}
      </p>

      <div className="flex justify-center gap-2">
        <Button
          variant="outline"
          size="lg"
          disabled={decide.isPending}
          onClick={() => decide.mutate('deny')}
        >
          {t('devices.decideDevice.deny')}
        </Button>
        <Button
          size="lg"
          disabled={decide.isPending}
          onClick={() => decide.mutate('approve')}
        >
          {decide.isPending && decide.variables === 'approve'
            ? t('devices.decideDevice.approving')
            : t('devices.decideDevice.approve')}
        </Button>
      </div>

      {decide.error && (
        <p role="alert" className="text-center text-destructive text-sm">
          {decide.error.message}
        </p>
      )}
    </div>
  );
}
