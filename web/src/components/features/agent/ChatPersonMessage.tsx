import { MessageCard } from '@/components/features/inbox/conversation/MessageCard';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { DownloadLink } from '@/components/shared/attachment/DownloadLink';
import { ReferenceToken } from '@/components/shared/chat-input/ReferenceToken';
import { ExpandableText } from '@/components/shared/ExpandableText';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { drawn } from '@/lib/attachment';
import type { ChatMessage, TargetStation } from '@/lib/chat';
import { stationReference } from '@/lib/chat-input';
import { t } from '@/lib/i18n';
import { stationPath } from '@/lib/station';
import { taskTracePath } from '@/lib/task';

type ChatPersonMessageProps = {
  slug: string;
  teamId: string;
  message: ChatMessage;
  targetStation?: TargetStation | null;
};

const REFERENCE_LINK =
  'rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring';

export function ChatPersonMessage({
  slug,
  teamId,
  message,
  targetStation,
}: ChatPersonMessageProps) {
  const images = message.attachments.filter((each) => drawn(each.contentType));
  const files = message.attachments.filter((each) => !drawn(each.contentType));
  const referenced =
    Boolean(targetStation) || files.length > 0 || message.traces.length > 0;

  return (
    <div className="flex flex-col gap-1.5">
      <MessageCard>
        <ExpandableText what={t('shared.expandableText.message')}>
          <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-6">
            {message.body}
            {message.body && referenced && ' '}
            {targetStation && (
              <TrailLink
                to={stationPath(
                  slug,
                  teamId,
                  targetStation.lineId,
                  targetStation.stationId,
                )}
                className={REFERENCE_LINK}
              >
                <ReferenceToken reference={stationReference(targetStation)} />
              </TrailLink>
            )}
            {files.map((file) => (
              <DownloadLink
                key={file.id}
                slug={slug}
                attachment={file}
                className={REFERENCE_LINK}
              >
                <ReferenceToken
                  reference={{ kind: 'file', key: file.id, name: file.name }}
                />
              </DownloadLink>
            ))}
            {message.traces.map((trace) => (
              <TrailLink
                key={trace.taskId}
                to={taskTracePath(slug, teamId, trace.taskId)}
                className={REFERENCE_LINK}
              >
                <ReferenceToken
                  reference={{
                    kind: 'trace',
                    key: trace.taskId,
                    name: trace.title,
                  }}
                />
              </TrailLink>
            ))}
          </p>
        </ExpandableText>
      </MessageCard>

      <AttachmentTiles attachments={images} />
    </div>
  );
}
