import { InboxRowSkeleton } from '@/components/features/inbox/InboxRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { Disclosure } from '@/components/shell/layout/Disclosure';
import { DisclosureRow } from '@/components/shell/layout/DisclosureRow';
import { t } from '@/lib/i18n';

type SkeletonSection = {
  open: boolean;
  onToggle: () => void;
};

type InboxListSkeletonProps = {
  open: SkeletonSection;
  running: SkeletonSection;
  resolved: SkeletonSection;
};

function SectionSkeleton({
  label,
  section,
}: {
  label: string;
  section: SkeletonSection;
}) {
  return (
    <>
      <DisclosureRow
        label={label}
        count={<SkeletonLine className="w-2" />}
        open={section.open}
        onToggle={section.onToggle}
        className="pl-2 font-medium text-xs"
      />

      <Disclosure open={section.open}>
        <li>
          <InboxRowSkeleton />
        </li>
      </Disclosure>
    </>
  );
}

export function InboxListSkeleton({
  open,
  running,
  resolved,
}: InboxListSkeletonProps) {
  return (
    <LoadingStatus
      label={t('inbox.inboxListSkeleton.loadingTheInbox')}
      className="flex flex-1 flex-col"
    >
      <SectionSkeleton
        label={t('inbox.inboxListSkeleton.open')}
        section={open}
      />

      <div className="mt-auto pt-4">
        <SectionSkeleton
          label={t('inbox.inboxListSkeleton.running')}
          section={running}
        />
        <SectionSkeleton
          label={t('inbox.inboxListSkeleton.resolved')}
          section={resolved}
        />
      </div>
    </LoadingStatus>
  );
}
