import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
}));

import {
  cancelAiChat,
  deleteAiApiKey,
  getAiCredentialStatus,
  loadAiConfig,
  saveAiApiKey,
  saveAiConfig,
  sendAiChat,
} from '../../services/desktopBridge';
import { DEFAULT_AI_PROVIDER_CONFIG } from '../validation';

describe('AI desktopBridge credential & transport commands', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('invokes save, status check, and delete credential commands without retrieving raw keys', async () => {
    invokeMock.mockResolvedValueOnce({
      providerId: 'openai-compatible',
      configured: true,
      maskedHint: '••••4321',
      backend: 'Windows Credential Manager',
    });

    const saved = await saveAiApiKey('openai-compatible', 'dummy-demo-key-4321');
    expect(invokeMock).toHaveBeenCalledWith('save_ai_api_key', {
      providerId: 'openai-compatible',
      apiKey: 'dummy-demo-key-4321',
    });
    expect(saved.configured).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('dummy-demo-key-4321');

    invokeMock.mockResolvedValueOnce({
      providerId: 'openai-compatible',
      configured: true,
      maskedHint: '••••4321',
      backend: 'Windows Credential Manager',
    });
    const status = await getAiCredentialStatus('openai-compatible');
    expect(invokeMock).toHaveBeenCalledWith('get_ai_credential_status', {
      providerId: 'openai-compatible',
    });
    expect(status.maskedHint).toBe('••••4321');

    invokeMock.mockResolvedValueOnce({
      providerId: 'openai-compatible',
      configured: false,
      maskedHint: null,
      backend: 'Windows Credential Manager',
    });
    const removed = await deleteAiApiKey('openai-compatible');
    expect(invokeMock).toHaveBeenCalledWith('delete_ai_api_key', {
      providerId: 'openai-compatible',
    });
    expect(removed.configured).toBe(false);
  });

  it('routes OpenAI and OpenAI-compatible config and chat commands to Rust backend IPC', async () => {
    invokeMock.mockResolvedValueOnce({
      config: DEFAULT_AI_PROVIDER_CONFIG,
      credential: {
        providerId: 'openai',
        configured: false,
        maskedHint: null,
        backend: 'Windows Credential Manager',
      },
    });
    const bundle = await loadAiConfig();
    expect(invokeMock).toHaveBeenCalledWith('load_ai_config');
    expect(bundle.config.providerId).toBe('openai');

    const compatConfig = {
      providerId: 'openai-compatible' as const,
      displayName: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4o-mini',
      systemPrompt: '',
      temperature: null,
    };

    invokeMock.mockResolvedValueOnce({
      config: compatConfig,
      credential: {
        providerId: 'openai-compatible',
        configured: true,
        maskedHint: '••••9999',
        backend: 'Windows Credential Manager',
      },
    });
    await saveAiConfig(compatConfig);
    expect(invokeMock).toHaveBeenCalledWith('save_ai_config', {
      config: compatConfig,
    });

    const chatRequest = {
      requestId: 'req-123',
      config: compatConfig,
      messages: [{ role: 'user' as const, content: 'Hello' }],
    };
    invokeMock.mockResolvedValueOnce({
      content: 'Hi there!',
      model: 'openai/gpt-4o-mini',
      finishReason: 'stop',
      usage: null,
    });
    const chatRes = await sendAiChat(chatRequest);
    expect(invokeMock).toHaveBeenCalledWith('send_ai_chat', { request: chatRequest });
    expect(chatRes.content).toBe('Hi there!');

    invokeMock.mockResolvedValueOnce(undefined);
    await cancelAiChat('req-123');
    expect(invokeMock).toHaveBeenCalledWith('cancel_ai_chat', { requestId: 'req-123' });
  });
});
