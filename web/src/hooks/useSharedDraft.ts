import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from '@hocuspocus/provider';
import type { WebSocketStatus } from '@hocuspocus/provider';
import type { Provider } from '@lexical/yjs';
import { useEffect, useMemo, useReducer, useState } from 'react';
import { Doc } from 'yjs';

import { useMe } from '@/hooks/useMe';
import {
  DRAFT_SYNCING,
  draftLink,
  onlineIn,
  syncedIn,
} from '@/lib/draft-link-machine';
import { nonEmpty } from '@/lib/non-empty';
import {
  collabUrl,
  colorOf,
  type DraftPerson,
  draftParts,
  lexicalProvider,
  type SharedAttachment,
  taskDraftName,
} from '@/lib/shared-draft';

export type SharedDraft = {
  readonly name: string;
  readonly doc: Doc;
  readonly provider: Provider;
  readonly me: DraftPerson;
  readonly online: boolean;
  readonly synced: boolean;
  readonly generation: number;
  readonly sentText: string;
  readonly attachments: readonly SharedAttachment[];
  readonly coAuthors: () => string[];
  readonly wrote: () => void;
  readonly share: (attachment: SharedAttachment) => void;
  readonly unshare: (key: string) => void;
};

type Live = {
  readonly generation: number;
  readonly sentText: string;
  readonly attachments: readonly SharedAttachment[];
};

type Connection = {
  readonly name: string;
  readonly doc: Doc;
  readonly provider: Provider;
  readonly me: DraftPerson;
};

const UNSENT: Live = {
  generation: 0,
  sentText: '',
  attachments: [],
};

export function useSharedDraft(taskId: string | undefined): SharedDraft | null {
  const me = useMe();
  const [connection, setConnection] = useState<Connection | null>(null);
  const [live, setLive] = useState<Live>(UNSENT);
  const [link, dispatch] = useReducer(draftLink, DRAFT_SYNCING);
  const id = me?.id;
  const name = me?.name;
  const image = me?.image ?? null;

  useEffect(() => {
    if (!nonEmpty(taskId) || !nonEmpty(id) || name === undefined) {
      return;
    }

    const doc = new Doc();
    const documentName = taskDraftName(taskId);
    const socket = new HocuspocusProviderWebsocket({
      url: collabUrl(window.location),
      autoConnect: false,
    });
    const provider = new HocuspocusProvider({
      websocketProvider: socket,
      name: documentName,
      document: doc,
      token: 'session',
    });
    const person: DraftPerson = { id, name, image, color: colorOf(id) };
    const { meta, attachments } = draftParts(doc);
    const showStatus = ({ status }: { status: WebSocketStatus }) =>
      dispatch({ type: 'status', status });
    const showSynced = () => dispatch({ type: 'synced' });
    const showGeneration = () => {
      const generation = meta.get('generation');
      const sent = meta.get('sent');

      setLive((shown) => ({
        ...shown,
        generation: typeof generation === 'number' ? generation : 0,
        sentText: typeof sent === 'string' ? sent : '',
      }));
    };
    const showAttachments = () =>
      setLive((shown) => ({ ...shown, attachments: attachments.toArray() }));
    provider.on('status', showStatus);
    provider.on('synced', showSynced);
    meta.observe(showGeneration);
    attachments.observe(showAttachments);

    const opened: Connection = {
      name: documentName,
      doc,
      provider: lexicalProvider(provider, socket),
      me: person,
    };
    // react-doctor-disable-next-line react-hooks-js/set-state-in-effect
    setConnection(opened); // oxlint-disable-line react/set-state-in-effect -- publishes the connection the effect opened

    return () => {
      provider.off('status', showStatus);
      provider.off('synced', showSynced);
      meta.unobserve(showGeneration);
      attachments.unobserve(showAttachments);
      provider.destroy();
      socket.destroy();
      doc.destroy();
      setConnection(null);
      setLive(UNSENT);
      dispatch({ type: 'closed' });
    };
  }, [taskId, id, name, image]);

  const actions = useMemo(() => {
    if (!connection) {
      return null;
    }

    const { writers, attachments } = draftParts(connection.doc);

    return {
      coAuthors: () =>
        [...writers.keys()].filter((each) => each !== connection.me.id),
      wrote: () => {
        if (!writers.has(connection.me.id)) {
          writers.set(connection.me.id, true);
        }
      },
      share: (attachment: SharedAttachment) => attachments.push([attachment]),
      unshare: (key: string) => {
        const at = attachments.toArray().findIndex((each) => each.key === key);

        if (at >= 0) {
          attachments.delete(at, 1);
        }
      },
    };
  }, [connection]);

  return useMemo(
    () =>
      connection && actions
        ? {
            ...connection,
            ...live,
            online: onlineIn(link),
            synced: syncedIn(link),
            ...actions,
          }
        : null,
    [connection, live, link, actions],
  );
}
