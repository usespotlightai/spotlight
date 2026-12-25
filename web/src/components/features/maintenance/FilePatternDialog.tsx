import { AddressedWarning } from '@/components/features/maintenance/AddressedWarning';
import { PatternTaskForm } from '@/components/features/maintenance/PatternTaskForm';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { usePatternTaskDraft } from '@/hooks/api/useMaintenance';
import { t } from '@/lib/i18n';
import type { PatternTaskEdit } from '@/lib/maintenance';
import { failed, loading } from '@/lib/query';

type FilePatternDialogProps = {
  teamId: string;
  patternId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFile: (task: PatternTaskEdit) => Promise<unknown>;
};

function DraftBody({
  teamId,
  patternId,
  onOpenChange,
  onFile,
}: Omit<FilePatternDialogProps, 'open'>) {
  const draft = usePatternTaskDraft(teamId, patternId, true);

  if (loading(draft)) {
    return (
      <div
        role="status"
        aria-label={t('maintenance.filePatternDialog.loadingTheTask')}
        className="flex flex-col gap-3"
      >
        <SkeletonLine className="w-40 text-sm leading-9" />
        <SkeletonLine className="w-full text-base leading-6" />
        <SkeletonLine className="w-3/4 text-sm leading-6" />
      </div>
    );
  }

  if (failed(draft) || !draft.data) {
    return (
      <CouldNotLoad
        what={t('maintenance.filePatternDialog.theTask')}
        retrying={draft.isFetching}
        onRetry={() => void draft.refetch()}
      />
    );
  }

  return (
    <>
      {draft.data.addressed !== null && (
        <AddressedWarning addressed={draft.data.addressed} />
      )}
      <PatternTaskForm
        draft={draft.data}
        onFile={onFile}
        onCancel={() => onOpenChange(false)}
      />
    </>
  );
}

export function FilePatternDialog({
  open,
  onOpenChange,
  ...body
}: FilePatternDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t('maintenance.filePatternDialog.fileATask')}
          </DialogTitle>
          <DialogDescription>
            {t('maintenance.filePatternDialog.readTheTaskBeforeYou')}
          </DialogDescription>
        </DialogHeader>

        {open && <DraftBody onOpenChange={onOpenChange} {...body} />}
      </DialogContent>
    </Dialog>
  );
}
