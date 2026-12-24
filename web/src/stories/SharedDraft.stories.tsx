import type { Provider } from '@lexical/yjs';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useMemo, useState } from 'react';
import { expect, waitFor } from 'storybook/test';
import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs';

import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import type { SharedDraft } from '@/hooks/useSharedDraft';
import {
  colorOf,
  type DraftPerson,
  draftParts,
  type SharedAttachment,
} from '@/lib/shared-draft';
import { partial } from '@/test/partial';

type State = NonNullable<ReturnType<Provider['awareness']['getLocalState']>>;

// Stands in for the sync server: one document and one set of presences that every writer joins.
class Room {
  readonly doc = new Doc();
  readonly states = new Map<number, State>();
  private readonly listeners = new Set<() => void>();

  join(doc: Doc): void {
    applyUpdate(doc, encodeStateAsUpdate(this.doc), this);
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== doc) {
        applyUpdate(doc, update, this);
      }
    });
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== this) {
        applyUpdate(this.doc, update, doc);
      }
    });
  }

  set(clientId: number, state: State | null): void {
    if (
      JSON.stringify(this.states.get(clientId) ?? null) ===
      JSON.stringify(state)
    ) {
      return;
    }

    if (state) {
      this.states.set(clientId, state);
    } else {
      this.states.delete(clientId);
    }

    for (const each of this.listeners) {
      each();
    }
  }

  on(listener: () => void): void {
    this.listeners.add(listener);
  }

  off(listener: () => void): void {
    this.listeners.delete(listener);
  }
}

const providerFor = (room: Room, doc: Doc): Provider => {
  const synced = new Set<(synced: boolean) => void>();
  const id = doc.clientID;

  return {
    awareness: {
      getLocalState: () => room.states.get(id) ?? null,
      getStates: () => room.states,
      on: (_type: 'update', cb: () => void) => room.on(cb),
      off: (_type: 'update', cb: () => void) => room.off(cb),
      setLocalState: (state: State | null) => room.set(id, state),
      setLocalStateField: (field: string, value: unknown) =>
        room.set(
          id,
          partial<State>({ ...room.states.get(id), [field]: value }),
        ),
    },
    connect: () => {
      room.join(doc);
      queueMicrotask(() => {
        for (const each of synced) {
          each(true);
        }
      });
    },
    disconnect: () => undefined,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    on: ((type: string, cb: (synced: boolean) => void) => {
      if (type === 'sync') {
        synced.add(cb);
      }
    }) as Provider['on'],
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    off: ((type: string, cb: (synced: boolean) => void) => {
      if (type === 'sync') {
        synced.delete(cb);
      }
    }) as Provider['off'],
  };
};

const useRoomDraft = (room: Room, person: Omit<DraftPerson, 'color'>) => {
  const [doc] = useState(() => new Doc());
  const provider = useMemo(() => providerFor(room, doc), [room, doc]);
  const me = useMemo(
    () => ({ ...person, color: colorOf(person.id) }),
    [person],
  );
  const [attachments, setAttachments] = useState<SharedAttachment[]>([]);

  useEffect(() => {
    const parts = draftParts(doc);
    const showAttachments = () => setAttachments(parts.attachments.toArray());

    parts.attachments.observe(showAttachments);

    return () => {
      parts.attachments.unobserve(showAttachments);
    };
  }, [doc]);

  return useMemo((): SharedDraft => {
    const { writers, attachments: shared } = draftParts(doc);

    return {
      name: 'task-draft:task_retries',
      doc,
      provider,
      me,
      online: true,
      synced: true,
      generation: 0,
      sentText: '',
      attachments,
      coAuthors: () => [...writers.keys()].filter((each) => each !== me.id),
      wrote: () => writers.set(me.id, true),
      share: (attachment) => shared.push([attachment]),
      unshare: (key) => {
        const at = shared.toArray().findIndex((each) => each.key === key);

        if (at >= 0) {
          shared.delete(at, 1);
        }
      },
    };
  }, [doc, provider, me, attachments]);
};

const ADA = { id: 'user_ada', name: 'Ada Lovelace', image: null };
const BEA = { id: 'user_bea', name: 'Bea Okafor', image: null };

function Writer({
  room,
  person,
}: {
  room: Room;
  person: Omit<DraftPerson, 'color'>;
}) {
  const shared = useRoomDraft(room, person);

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-muted-foreground text-xs">{person.name}’s screen</h2>
      <ChatInput
        slug="acme"
        label={`Message Implementation as ${person.name}`}
        placeholder="Write a message…"
        pending={false}
        settings={null}
        shared={shared}
        onSend={(_message, sent) => sent()}
      />
    </section>
  );
}

function SharedDraftPage() {
  const [room] = useState(() => new Room());

  return (
    <div className="grid gap-8 p-8 md:grid-cols-2">
      <Writer room={room} person={ADA} />
      <Writer room={room} person={BEA} />
    </div>
  );
}

const meta = {
  title: 'Team/Runs/Run/Shared draft',
  component: SharedDraftPage,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof SharedDraftPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const TwoWriters: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('textbox', {
        name: 'Message Implementation as Ada Lovelace',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('textbox', {
        name: 'Message Implementation as Bea Okafor',
      }),
    ).toBeVisible();
  },
};

export const WritingTogether: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('textbox', {
        name: 'Message Implementation as Ada Lovelace',
      }),
    );
    await userEvent.keyboard('Ship the retry fix');
    const bea = canvas.getByRole('textbox', {
      name: 'Message Implementation as Bea Okafor',
    });
    await waitFor(() => expect(bea).toHaveTextContent('Ship the retry fix'));
  },
};
