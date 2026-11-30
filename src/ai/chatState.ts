import type { AIChatMessage, AIChatMessageInput, AIRole, AIUsage } from './types';

export type AIChatStatus = 'idle' | 'loading' | 'error';

export const DEFAULT_AI_PANEL_WIDTH = 340;
export const MIN_AI_PANEL_WIDTH = 260;
export const MAX_AI_PANEL_WIDTH = 560;

export interface AIChatState {
  messages: AIChatMessage[];
  status: AIChatStatus;
  activeRequestId: string | null;
  errorMessage: string | null;
}

export type AIChatAction =
  | { type: 'SUBMIT_START'; requestId: string; userMessage: AIChatMessage }
  | { type: 'SUBMIT_SUCCESS'; requestId: string; assistantMessage: AIChatMessage }
  | { type: 'SUBMIT_ERROR'; requestId: string; errorMessage: string }
  | { type: 'SUBMIT_CANCELLED'; requestId: string }
  | { type: 'DISMISS_ERROR' }
  | { type: 'CLEAR_CHAT' };

export const initialAIChatState: AIChatState = {
  messages: [],
  status: 'idle',
  activeRequestId: null,
  errorMessage: null,
};

export function clampAiPanelWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_AI_PANEL_WIDTH;
  }
  return Math.min(MAX_AI_PANEL_WIDTH, Math.max(MIN_AI_PANEL_WIDTH, Math.round(width)));
}

export function canSubmitPrompt(status: AIChatStatus, draft: string): boolean {
  return status !== 'loading' && draft.trim().length > 0;
}

export function createChatMessage(
  role: AIRole,
  content: string,
  extra?: {
    model?: string;
    usage?: AIUsage | null;
    id?: string;
    createdAt?: number;
    requestId?: string;
  },
): AIChatMessage {
  return {
    id: extra?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role,
    content,
    createdAt: extra?.createdAt ?? Date.now(),
    requestId: extra?.requestId,
    model: extra?.model,
    usage: extra?.usage,
  };
}

export function buildOutboundConversation(
  history: AIChatMessage[],
  systemPrompt: string,
): AIChatMessageInput[] {
  const messages: AIChatMessageInput[] = [];
  const trimmedSystem = systemPrompt.trim();
  if (trimmedSystem) {
    messages.push({ role: 'system', content: trimmedSystem });
  }
  for (const item of history) {
    if (item.role === 'user' || item.role === 'assistant') {
      const trimmed = item.content.trim();
      if (trimmed) {
        messages.push({ role: item.role, content: trimmed });
      }
    }
  }
  return messages;
}

export function aiChatReducer(state: AIChatState, action: AIChatAction): AIChatState {
  switch (action.type) {
    case 'SUBMIT_START':
      if (state.status === 'loading') {
        return state;
      }
      return {
        ...state,
        messages: [...state.messages, action.userMessage],
        status: 'loading',
        activeRequestId: action.requestId,
        errorMessage: null,
      };

    case 'SUBMIT_SUCCESS':
      if (state.activeRequestId !== action.requestId) {
        return state;
      }
      return {
        ...state,
        messages: [...state.messages, action.assistantMessage],
        status: 'idle',
        activeRequestId: null,
        errorMessage: null,
      };

    case 'SUBMIT_ERROR':
      if (state.activeRequestId !== action.requestId) {
        return state;
      }
      return {
        ...state,
        status: 'error',
        activeRequestId: null,
        errorMessage: action.errorMessage,
      };

    case 'SUBMIT_CANCELLED':
      if (state.activeRequestId !== action.requestId) {
        return state;
      }
      return {
        ...state,
        status: 'idle',
        activeRequestId: null,
        errorMessage: null,
      };

    case 'DISMISS_ERROR':
      return {
        ...state,
        status: state.status === 'error' ? 'idle' : state.status,
        errorMessage: null,
      };

    case 'CLEAR_CHAT':
      return {
        ...initialAIChatState,
      };
  }
}

export interface MessageSegment {
  kind: 'text' | 'code';
  content: string;
  language?: string;
}

export function parseMessageSegments(content: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  const fenceRegex = /```([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      const textPart = content.slice(lastIndex, match.index);
      if (textPart) {
        segments.push({ kind: 'text', content: textPart });
      }
    }
    const lang = match[1]?.trim() || undefined;
    segments.push({
      kind: 'code',
      content: match[2]?.replace(/\r?\n$/, '') ?? '',
      language: lang,
    });
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < content.length) {
    segments.push({ kind: 'text', content: content.slice(lastIndex) });
  }

  if (segments.length === 0) {
    segments.push({ kind: 'text', content });
  }

  return segments;
}
