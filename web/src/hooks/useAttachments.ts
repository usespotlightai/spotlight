import {
  type ClipboardEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useReducer,
  useRef,
} from 'react';

import {
  allowFileDrop,
  drawn,
  dropFiles,
  type PendingAttachment,
  pasteFiles,
  sizeProblem,
} from '@/lib/attachment';
import { attachmentsMachine } from '@/lib/attachments-machine';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { uploadAttachment } from '@/lib/upload-attachment';

const uniqueKey = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const abort = (uploads: Map<string, AbortController>, key: string) => {
  uploads.get(key)?.abort();
  uploads.delete(key);
};

type Ready = PendingAttachment & { readonly state: 'ready' };

type AttachmentsResult = {
  attachments: readonly PendingAttachment[];
  ids: string[];
  add: (files: readonly File[]) => PendingAttachment[];
  remove: (key: string) => void;
  clear: () => void;
  restore: (back: readonly PendingAttachment[]) => void;
  handlers: {
    onDragOver: (event: DragEvent) => void;
    onDropCapture: (event: DragEvent) => void;
    onPasteCapture: (event: ClipboardEvent) => void;
  };
};

export function useAttachments(
  slug: string,
  onReady?: (attachment: Ready) => void,
  initial: readonly PendingAttachment[] = [],
): AttachmentsResult {
  const [attachments, dispatch] = useReducer(attachmentsMachine, initial);
  const ready = useRef(onReady);
  const uploads = useRef(new Map<string, AbortController>());

  useEffect(() => {
    ready.current = onReady;
  });

  useEffect(() => {
    const running = uploads.current;

    return () => {
      for (const controller of running.values()) {
        controller.abort();
      }
      running.clear();
    };
  }, []);

  const upload = (file: File, pending: PendingAttachment) => {
    const controller = new AbortController();
    uploads.current.set(pending.key, controller);

    uploadAttachment({ slug, file, signal: controller.signal })
      .then(
        ({ id }) => {
          if (controller.signal.aborted) {
            return;
          }

          const uploadedAt = Date.now();

          dispatch({ type: 'uploaded', key: pending.key, id, uploadedAt });
          ready.current?.({ ...pending, state: 'ready', id, uploadedAt });
        },
        () => {
          if (!controller.signal.aborted) {
            dispatch({
              type: 'failed',
              key: pending.key,
              problem: t('common.useAttachments.uploadFailed'),
            });
          }
        },
      )
      .finally(() => {
        if (uploads.current.get(pending.key) === controller) {
          uploads.current.delete(pending.key);
        }
      });
  };

  const add = (files: readonly File[]): PendingAttachment[] => {
    const added = files.map((file) => {
      const problem = sizeProblem(file);

      const pending: PendingAttachment = {
        key: uniqueKey(),
        name: file.name,
        size: file.size,
        contentType: file.type,
        imageSource: drawn(file.type) ? { blob: file } : null,
        ...(nonEmpty(problem)
          ? { state: 'failed', problem }
          : { state: 'uploading' }),
      };

      return { file, pending };
    });

    dispatch({ type: 'added', added: added.map(({ pending }) => pending) });

    for (const { file, pending } of added) {
      if (pending.state === 'uploading') {
        upload(file, pending);
      }
    }

    return added.map(({ pending }) => pending);
  };

  const remove = useCallback((key: string) => {
    abort(uploads.current, key);
    dispatch({ type: 'removed', key });
  }, []);

  const clear = () => {
    for (const controller of uploads.current.values()) {
      controller.abort();
    }
    uploads.current.clear();
    dispatch({ type: 'cleared' });
  };

  const restore = useCallback((back: readonly PendingAttachment[]) => {
    dispatch({ type: 'restored', back });
  }, []);

  return {
    attachments,
    ids: attachments.flatMap((each) =>
      each.state === 'ready' ? [each.id] : [],
    ),
    add,
    remove,
    clear,
    restore,
    handlers: {
      onDragOver: allowFileDrop,
      onDropCapture: (event: DragEvent) => dropFiles(event, add),
      onPasteCapture: (event: ClipboardEvent) => pasteFiles(event, add),
    },
  };
}
