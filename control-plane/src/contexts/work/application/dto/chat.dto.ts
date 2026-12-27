import type {
  ChatSummary,
  ChatView,
} from '@work/application/ports/chat-reader.port';
import { CHAT_PULL_REQUEST_STATES } from '@work/application/read-models/chat-pull-request-state';
import { CHAT_MESSAGE_KINDS } from '@work/domain/entities/chat-message.entity';
import { CHAT_SCOPES } from '@work/domain/value-objects/chat-scope.vo';
import { TASK_ENDING_STATES } from '@work/domain/value-objects/task-ending.vo';

export const CHAT_MESSAGE_KIND_NAMES = CHAT_MESSAGE_KINDS;

export const CHAT_PULL_REQUEST_STATE_NAMES = CHAT_PULL_REQUEST_STATES;

export const CHAT_SCOPE_NAMES = CHAT_SCOPES;

export const TASK_ENDING_STATE_NAMES = TASK_ENDING_STATES;

export type ChatSummaryDto = ChatSummary;

export type ChatDto = ChatView;
