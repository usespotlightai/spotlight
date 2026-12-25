import { CopyIconAction } from '@/components/shared/CopyIconAction';
import {
  EDITOR_NAMES,
  type EditorApp,
  type EditorSetupReason,
  editorSetupSteps,
} from '@/lib/editor';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type EditorSetupProps = {
  app: EditorApp;
  reason: EditorSetupReason;
  origin: string;
};

export function EditorSetup({ app, reason, origin }: EditorSetupProps) {
  const name = EDITOR_NAMES[app];

  return (
    <div className="flex w-80 flex-col gap-3 p-2">
      {reason === 'not-connected' ? (
        <div className="flex flex-col gap-1">
          <p className="font-medium text-foreground text-sm">
            {t('editor.editorSetup.nameDidNotConnectTo', { name })}
          </p>
          <p className="text-muted-foreground text-xs leading-5">
            {t('editor.editorSetup.ifASpotlightLoginPage')}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <p className="font-medium text-foreground text-sm">
            {t('editor.editorSetup.setUpThisComputerOnce')}
          </p>
          <p className="text-muted-foreground text-xs leading-5">
            {t('editor.editorSetup.ifNameDidNotOpen', { name })}
          </p>
        </div>
      )}

      <ol className="flex flex-col gap-2.5">
        {editorSetupSteps(origin, app).map((step, at) => (
          <li key={step.title} className="flex items-start gap-2">
            <span className="w-3 shrink-0 pt-px text-muted-foreground text-xs tabular-nums">
              {at + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-muted-foreground text-xs">
                {step.title}
              </span>
              <span className="select-text overflow-x-auto whitespace-pre text-foreground text-sm">
                {step.command}
              </span>
              {nonEmpty(step.note) && (
                <span className="text-muted-foreground text-xs leading-5">
                  {step.note}
                </span>
              )}
            </div>
            <CopyIconAction
              text={step.command}
              label={t('editor.editorSetup.copyStep', { step: step.title })}
            />
          </li>
        ))}
      </ol>

      <p className="text-muted-foreground text-xs leading-5">
        {t('editor.editorSetup.nameAlsoNeedsTheRemote', { name })}
      </p>
    </div>
  );
}
