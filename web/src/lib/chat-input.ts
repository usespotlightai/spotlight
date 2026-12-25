import { createContext, useContext } from 'react';

import type { Attachment, PendingAttachment } from '@/lib/attachment';
import type { SharedTrace, TargetStation } from '@/lib/chat';
import { t } from '@/lib/i18n';

type ReferenceKind = 'file' | 'trace' | 'station';

export const DRAFT_SENT = 'draft-sent';

export interface Reference {
  readonly kind: ReferenceKind;
  readonly key: string;
  readonly name: string;
}

export interface Written {
  readonly text: string;
  readonly references: readonly Reference[];
}

export interface Outgoing {
  readonly body: string;
  readonly attachments: string[];
  readonly files: Attachment[];
  readonly traces: string[];
  readonly targetStation: string | null;
  readonly coAuthors?: string[];
  readonly draftGeneration?: number;
}

const CODE = new Set([
  'json',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'go',
  'rb',
  'rs',
  'java',
  'yml',
  'yaml',
  'toml',
  'sh',
  'sql',
  'html',
  'css',
]);

export const traceReference = (trace: SharedTrace): Reference => ({
  kind: 'trace',
  key: trace.taskId,
  name: trace.title,
});

export const stationReference = (station: TargetStation): Reference => ({
  kind: 'station',
  key: station.stationId,
  name: t('common.chatInput.stationNameOnLineName', {
    stationName: station.stationName,
    lineName: station.lineName,
  }),
});

export const targetStationIdIn = (
  references: readonly Reference[],
): string | null =>
  references.find((each) => each.kind === 'station')?.key ?? null;

export const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
};

export const isCode = (name: string): boolean => CODE.has(extensionOf(name));

export const ReferenceStates = createContext<
  ReadonlyMap<string, PendingAttachment>
>(new Map());

export const useReferenceState = (key: string): PendingAttachment | undefined =>
  useContext(ReferenceStates).get(key);
