import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AIChatPanel } from '../../components/AIChatPanel';
import { SettingsModal } from '../../components/SettingsModal';
import {
  aiChatReducer,
  buildOutboundConversation,
  canSubmitPrompt,
  clampAiPanelWidth,
  createChatMessage,
  DEFAULT_AI_PANEL_WIDTH,
  initialAIChatState,
  MAX_AI_PANEL_WIDTH,
  MIN_AI_PANEL_WIDTH,
  parseMessageSegments,
} from '../chatState';
import {
  OPENAI_COMPATIBLE_DESCRIPTOR,
  OPENAI_DESCRIPTOR,
} from '../providers/openAiCompatibleProvider';
import { DEFAULT_AI_PROVIDER_CONFIG } from '../validation';

describe('AI chat state, history, and UI components', () => {
  it('enforces loading/duplicate submission guards and maintains multi-turn history', () => {
    expect(canSubmitPrompt('idle', '')).toBe(false);
    expect(canSubmitPrompt('idle', '   ')).toBe(false);
    expect(canSubmitPrompt('idle', 'Hello AI')).toBe(true);
    expect(canSubmitPrompt('loading', 'Hello AI')).toBe(false);

    const userMsg1 = createChatMessage('user', 'What does Tauri use for HTTP?', {
      id: 'u1',
      createdAt: 1,
    });
    const loading = aiChatReducer(initialAIChatState, {
      type: 'SUBMIT_START',
      requestId: 'req-1',
      userMessage: userMsg1,
    });
    expect(loading.status).toBe('loading');
    expect(loading.messages).toHaveLength(1);

    // Duplicate SUBMIT_START while loading is ignored.
    const dupIgnored = aiChatReducer(loading, {
      type: 'SUBMIT_START',
      requestId: 'req-dup',
      userMessage: createChatMessage('user', 'Duplicate', { id: 'u-dup', createdAt: 2 }),
    });
    expect(dupIgnored).toBe(loading);

    // Stale completion for another requestId is ignored.
    const staleIgnored = aiChatReducer(loading, {
      type: 'SUBMIT_SUCCESS',
      requestId: 'req-other',
      assistantMessage: createChatMessage('assistant', 'Stale', { id: 'a-stale', createdAt: 3 }),
    });
    expect(staleIgnored).toBe(loading);

    const done1 = aiChatReducer(loading, {
      type: 'SUBMIT_SUCCESS',
      requestId: 'req-1',
      assistantMessage: createChatMessage('assistant', 'Rust backend commands.', {
        id: 'a1',
        createdAt: 4,
        model: 'gpt-4o-mini',
      }),
    });
    expect(done1.status).toBe('idle');
    expect(done1.messages).toHaveLength(2);

    const outbound = buildOutboundConversation(done1.messages, 'Be concise.');
    expect(outbound).toEqual([
      { role: 'system', content: 'Be concise.' },
      { role: 'user', content: 'What does Tauri use for HTTP?' },
      { role: 'assistant', content: 'Rust backend commands.' },
    ]);

    // Errors preserve prior messages and recover cleanly on dismiss/clear.
    const nextReq = aiChatReducer(done1, {
      type: 'SUBMIT_START',
      requestId: 'req-2',
      userMessage: createChatMessage('user', 'Follow-up', { id: 'u2', createdAt: 5 }),
    });
    const errored = aiChatReducer(nextReq, {
      type: 'SUBMIT_ERROR',
      requestId: 'req-2',
      errorMessage: 'Rate limit exceeded',
    });
    expect(errored.status).toBe('error');
    expect(errored.errorMessage).toBe('Rate limit exceeded');
    expect(errored.messages).toHaveLength(3);

    const dismissed = aiChatReducer(errored, { type: 'DISMISS_ERROR' });
    expect(dismissed.status).toBe('idle');
    expect(dismissed.errorMessage).toBeNull();

    const cleared = aiChatReducer(dismissed, { type: 'CLEAR_CHAT' });
    expect(cleared).toEqual(initialAIChatState);
  });

  it('splits code fences cleanly and clamps panel width', () => {
    expect(clampAiPanelWidth(0)).toBe(DEFAULT_AI_PANEL_WIDTH);
    expect(clampAiPanelWidth(100)).toBe(MIN_AI_PANEL_WIDTH);
    expect(clampAiPanelWidth(900)).toBe(MAX_AI_PANEL_WIDTH);

    const segments = parseMessageSegments('Before\n```ts\nconst x = 1;\n```\nAfter');
    expect(segments).toEqual([
      { kind: 'text', content: 'Before\n' },
      { kind: 'code', content: 'const x = 1;', language: 'ts' },
      { kind: 'text', content: '\nAfter' },
    ]);
  });

  it('renders AIChatPanel empty, active, loading, and error states without leaking secrets', () => {
    const hidden = renderToStaticMarkup(
      createElement(AIChatPanel, {
        isOpen: false,
        width: 340,
        providerLabel: 'OpenAI-Compatible',
        model: 'gpt-4o-mini',
        credentialConfigured: false,
        configErrors: [],
        messages: [],
        status: 'idle',
        errorMessage: null,
        onSubmitPrompt: () => true,
        onCancelRequest: vi.fn(),
        onClearChat: vi.fn(),
        onDismissError: vi.fn(),
        onOpenSettings: vi.fn(),
        onClosePanel: vi.fn(),
      }),
    );
    expect(hidden).toBe('');

    const html = renderToStaticMarkup(
      createElement(AIChatPanel, {
        isOpen: true,
        width: 340,
        providerLabel: 'OpenAI-Compatible',
        model: 'gpt-4o-mini',
        credentialConfigured: true,
        configErrors: [],
        messages: [
          createChatMessage('user', 'Show TS snippet', { id: 'u1', createdAt: 1 }),
          createChatMessage('assistant', 'Here:\n```ts\nconst ok = true;\n```', {
            id: 'a1',
            createdAt: 2,
            model: 'gpt-4o-mini',
            usage: { totalTokens: 22 },
          }),
        ],
        status: 'loading',
        errorMessage: 'Authentication failed (HTTP 401)',
        errorCode: 'AUTH_ERROR',
        onSubmitPrompt: () => true,
        onCancelRequest: vi.fn(),
        onClearChat: vi.fn(),
        onDismissError: vi.fn(),
        onOpenSettings: vi.fn(),
        onClosePanel: vi.fn(),
      }),
    );

    expect(html).toContain('AI CHAT');
    expect(html).toContain('OpenAI-Compatible · gpt-4o-mini');
    expect(html).toContain('Show TS snippet');
    expect(html).toContain('const ok = true;');
    expect(html).toContain('22 tokens');
    expect(html).toContain('Generating response...');
    expect(html).toContain('Authentication failed (HTTP 401)');
    expect(html).toContain('Settings');
    expect(html).toContain('Cancel');
  });

  it('renders SettingsModal AI Provider tab with OpenAI and configurable OpenAI-compatible fields', () => {
    const baseBundle = {
      global: {
        fontSize: 14,
        tabSize: 2,
        wordWrap: 'off' as const,
        theme: 'dark' as const,
        terminalShell: '',
      },
      project: null,
      effective: {
        fontSize: 14,
        tabSize: 2,
        wordWrap: 'off' as const,
        theme: 'dark' as const,
        terminalShell: '',
      },
      hasWorkspace: false,
    };

    const openaiHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        isOpen: true,
        initialTab: 'ai',
        bundle: baseBundle,
        aiConfigBundle: {
          config: DEFAULT_AI_PROVIDER_CONFIG,
          credential: {
            providerId: 'openai',
            configured: true,
            maskedHint: '••••8888',
            backend: 'Windows Credential Manager',
          },
        },
        providerDescriptors: [OPENAI_DESCRIPTOR, OPENAI_COMPATIBLE_DESCRIPTOR],
        onClose: vi.fn(),
        onSaveGlobal: vi.fn(async () => undefined),
        onSaveProject: vi.fn(async () => undefined),
        onSaveAiConfig: vi.fn(async () => undefined),
        onSaveAiApiKey: vi.fn(async () => undefined),
        onDeleteAiApiKey: vi.fn(async () => undefined),
      }),
    );

    expect(openaiHtml).toContain('AI Provider');
    expect(openaiHtml).toContain('OpenAI');
    expect(openaiHtml).toContain('OpenAI-Compatible');
    expect(openaiHtml).toContain('Windows Credential Manager');
    expect(openaiHtml).toContain('Stored (••••8888)');
    expect(openaiHtml).toContain('type="password"');
    expect(openaiHtml).toContain('Replace Key');
    expect(openaiHtml).toContain('Remove Key');
    expect(openaiHtml).toContain('not free by default');

    const compatHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        isOpen: true,
        initialTab: 'ai',
        bundle: baseBundle,
        aiConfigBundle: {
          config: {
            providerId: 'openai-compatible',
            displayName: 'OpenRouter',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'openai/gpt-4o-mini',
            systemPrompt: '',
            temperature: null,
          },
          credential: {
            providerId: 'openai-compatible',
            configured: false,
            maskedHint: null,
            backend: 'Windows Credential Manager',
          },
        },
        providerDescriptors: [OPENAI_DESCRIPTOR, OPENAI_COMPATIBLE_DESCRIPTOR],
        onClose: vi.fn(),
        onSaveGlobal: vi.fn(async () => undefined),
        onSaveProject: vi.fn(async () => undefined),
        onSaveAiConfig: vi.fn(async () => undefined),
        onSaveAiApiKey: vi.fn(async () => undefined),
        onDeleteAiApiKey: vi.fn(async () => undefined),
      }),
    );

    expect(compatHtml).toContain('Provider Display Name');
    expect(compatHtml).toContain('Provider Preset (optional)');
    expect(compatHtml).toContain('OpenRouter');
    expect(compatHtml).toContain('https://openrouter.ai/api/v1');
    expect(compatHtml).toContain('openai/gpt-4o-mini');
    expect(compatHtml).toContain('Not configured');
    expect(compatHtml).toContain('Save Key');
  });

  it('renders AIChatPanel secret-file exclusions cleanly without presets', () => {
    const html = renderToStaticMarkup(
      createElement(AIChatPanel, {
        isOpen: true,
        width: 340,
        providerLabel: 'OpenAI-Compatible',
        model: 'gpt-4o',
        credentialConfigured: true,
        configErrors: [],
        messages: [],
        status: 'idle',
        errorMessage: null,
        activeFilePath: 'C:\\repo\\.env.local',
        activeFileContent: 'API_KEY=secret',
        onSubmitPrompt: () => true,
        onCancelRequest: vi.fn(),
        onClearChat: vi.fn(),
        onDismissError: vi.fn(),
        onOpenSettings: vi.fn(),
        onClosePanel: vi.fn(),
      }),
    );

    expect(html).toContain('AI CHAT');
    expect(html).toContain('Hide');
    expect(html).toContain('Excluded (**/.env*)');
    expect(html).not.toContain('API_KEY=secret');
  });
});
