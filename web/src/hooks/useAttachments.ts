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
  type Attachment,
  drawn,
  dropFiles,
  filesOf,
  type PendingAttachment,
  pasteFiles,
  sizeProblem,
} from '@/lib/attachment';
import { attachmentsMachine } from '@/lib/attachments-machine';
import { UPLOAD_MAX_AGE_MS } from '@/lib/chat-draft';
import {
  deviceFileState,
  forgetOnDevice,
  holdOnPage,
  keepOnDevice,
  startUpload,
  watchDeviceFiles,
} from '@/lib/device-files';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { unreachable } from '@/lib/saved-queue';
import { uploadAttachment } from '@/lib/upload-attachment';

const uniqueKey = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const abort = (uploads: Map<string, AbortController>, key: string) => {
  uploads.get(key)?.abort();
  uploads.delete(key);
};

type Ready = PendingAttachment & { readonly state: 'ready' };

const isExpired = ({ uploadedAt }: Ready): boolean =>
  Date.now() - (uploadedAt ?? 0) > UPLOAD_MAX_AGE_MS;

type AttachmentsResult = {
  attachments: readonly PendingAttachment[];
  files: Attachment[];
  add: (files: readonly File[]) => PendingAttachment[];
  remove: (key: string) => void;
  clear: () => void;
  releaseKept: () => void;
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
  const latest = useRef(attachments);
  const uploads = useRef(new Map<string, AbortController>());

  useEffect(() => {
    ready.current = onReady;
    latest.current = attachments;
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

  const onDevice = attachments
    .flatMap((each) =>
      each.state === 'ready' && each.onDevice !== undefined ? [each.id] : [],
    )
    .join(' ');

  useEffect(() => {
    if (onDevice === '') {
      return;
    }

    const follow = (each: Ready) => {
      const { key, id } = each;
      const state = deviceFileState(id);
      const waits = each.onDevice === 'waiting';

      if (state === 'uploaded' && waits) {
        const uploadedAt = Date.now();

        const event = { type: 'uploaded', key, id, uploadedAt } as const;

        // The next news can come before the next render.
        latest.current = attachmentsMachine(latest.current, event);
        dispatch(event);
        ready.current?.({ ...each, uploadedAt, onDevice: 'uploaded' });
      } else if (state === 'refused') {
        dispatch({
          type: 'failed',
          key,
          problem: t('common.useAttachments.uploadFailed'),
        });
      } else if (state === 'missing' && (waits || isExpired(each))) {
        dispatch({
          type: 'failed',
          key,
          problem: t('common.useAttachments.noLongerHere'),
        });
      }
    };
    const followAll = () => {
      for (const each of latest.current) {
        if (each.state === 'ready' && each.onDevice !== undefined) {
          follow(each);
        }
      }
    };

    const ids = onDevice.split(' ');
    const releases = ids.map(holdOnPage);

    for (const id of ids) {
      startUpload(id);
    }

    followAll();
    const silence = watchDeviceFiles(followAll);

    return () => {
      silence();

      for (const release of releases) {
        release();
      }
    };
  }, [onDevice]);

  const upload = (file: File, pending: PendingAttachment) => {
    const controller = new AbortController();
    const id = crypto.randomUUID();
    uploads.current.set(pending.key, controller);

    const keep = async (error: unknown) => {
      const kept =
        !controller.signal.aborted &&
        unreachable(error) &&
        (await keepOnDevice(id, { slug, file }));

      if (controller.signal.aborted) {
        void forgetOnDevice([id]);
        return;
      }

      dispatch(
        kept
          ? { type: 'kept', key: pending.key, id, keptAt: Date.now() }
          : {
              type: 'failed',
              key: pending.key,
              problem: t('common.useAttachments.uploadFailed'),
            },
      );
    };

    uploadAttachment({ slug, id, file, signal: controller.signal })
      .then(() => {
        if (controller.signal.aborted) {
          return;
        }

        const uploadedAt = Date.now();

        dispatch({ type: 'uploaded', key: pending.key, id, uploadedAt });
        ready.current?.({ ...pending, state: 'ready', id, uploadedAt });
      }, keep)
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
    const removed = latest.current.find((each) => each.key === key);

    if (removed?.state === 'ready' && removed.onDevice !== undefined) {
      void forgetOnDevice([removed.id]);
    }

    abort(uploads.current, key);
    dispatch({ type: 'removed', key });
  }, []);

  // Their message has them now, so they stay on the device.
  const releaseKept = () => {
    for (const each of attachments) {
      if (each.state === 'ready' && each.onDevice === 'waiting') {
        dispatch({ type: 'removed', key: each.key });
      }
    }
  };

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
    files: filesOf(attachments),
    add,
    remove,
    clear,
    releaseKept,
    restore,
    handlers: {
      onDragOver: allowFileDrop,
      onDropCapture: (event: DragEvent) => dropFiles(event, add),
      onPasteCapture: (event: ClipboardEvent) => pasteFiles(event, add),
    },
  };
}
