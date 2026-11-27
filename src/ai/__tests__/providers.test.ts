import { describe, expect, it, vi } from 'vitest';
import { AIProviderRegistry, createDefaultProviderRegistry } from '../providerRegistry';
import { MockAIProvider } from '../providers/mockProvider';
import { OpenAICompatibleProvider } from '../providers/openAiCompatibleProvider';
import { AIProviderError, type AIChatRequest, type AIProvider } from '../types';
import { DEFAULT_AI_PROVIDER_CONFIG } from '../validation';

describe('AI provider architecture', () => {
  it('supports provider registry lookups and adding future providers cleanly', () => {
    const registry = createDefaultProviderRegistry({
      sendChat: vi.fn(),
    });
    expect(registry.has('openai-compatible')).toBe(true);
    expect(registry.listDescriptors().map((d) => d.id)).toEqual(['openai-compatible']);

    const mock = new MockAIProvider();
    registry.register(mock);
    expect(registry.has('mock')).toBe(true);

    const customProvider: AIProvider = {
      descriptor: {
        id: 'future-anthropic',
        label: 'Anthropic',
        description: 'Future provider adapter',
        defaultBaseUrl: 'https://api.anthropic.com',
        defaultModel: 'claude-sonnet',
        suggestedModels: [],
        requiresApiKey: true,
        requiresBaseUrl: true,
      },
      validateConfig: (cfg) => ({ valid: true, config: cfg }),
      sendChat: async () => ({
        content: 'Future response',
        model: 'claude-sonnet',
        finishReason: 'stop',
        usage: null,
      }),
    };
    registry.register(customProvider);
    expect(registry.listDescriptors().map((d) => d.id)).toEqual([
      'openai-compatible',
      'mock',
      'future-anthropic',
    ]);
  });

  it('records conversation history and returns deterministic mock responses', async () => {
    const mock = new MockAIProvider();
    const res1 = await mock.sendChat({
      requestId: 'r1',
      config: { ...DEFAULT_AI_PROVIDER_CONFIG, providerId: 'mock', model: 'mock-1' },
      messages: [{ role: 'user', content: 'Explain closures' }],
    });
    expect(res1.content).toContain('Explain closures');
    expect(mock.recordedRequests).toHaveLength(1);

    const res2 = await mock.sendChat({
      requestId: 'r2',
      config: { ...DEFAULT_AI_PROVIDER_CONFIG, providerId: 'mock', model: 'mock-1' },
      messages: [
        { role: 'user', content: 'Explain closures' },
        { role: 'assistant', content: res1.content },
        { role: 'user', content: 'Give a short example' },
      ],
    });
    expect(res2.content).toContain('Give a short example');
    expect(mock.recordedRequests[1]?.messages).toHaveLength(3);
  });

  it('handles transport success, invalid responses, redacted errors, and cancellation in OpenAICompatibleProvider', async () => {
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const sendSpy = vi.fn(async (req: AIChatRequest) => ({
      content: `Echo(${req.messages.length})`,
      model: req.config.model,
      finishReason: 'stop',
      usage: { promptTokens: 4, completionTokens: 2, totalTokens: 6 },
    }));

    const provider = new OpenAICompatibleProvider({
      sendChat: sendSpy,
      cancelChat: cancelSpy,
    });

    const ok = await provider.sendChat({
      requestId: 'req-ok',
      config: DEFAULT_AI_PROVIDER_CONFIG,
      messages: [{ role: 'user', content: 'Hello AI' }],
    });
    expect(ok.content).toBe('Echo(1)');
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Invalid empty payload rejected cleanly.
    const emptyProvider = new OpenAICompatibleProvider({
      sendChat: async () => ({
        content: '   ',
        model: 'gpt-4o-mini',
        finishReason: null,
        usage: null,
      }),
    });
    await expect(
      emptyProvider.sendChat({
        requestId: 'req-empty',
        config: DEFAULT_AI_PROVIDER_CONFIG,
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });

    // Error message redacts sensitive tokens.
    const errProvider = new OpenAICompatibleProvider({
      sendChat: async () => {
        throw new Error(
          JSON.stringify({
            code: 'AUTH_ERROR',
            message: 'Auth failed for Bearer sk-live1234567890abcdef',
            statusCode: 401,
          }),
        );
      },
    });
    await expect(
      errProvider.sendChat({
        requestId: 'req-auth-err',
        config: DEFAULT_AI_PROVIDER_CONFIG,
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AIProviderError &&
        err.code === 'AUTH_ERROR' &&
        err.statusCode === 401 &&
        !err.message.includes('sk-live1234567890abcdef')
      );
    });

    // Cancellation invokes cancelChat and rejects with CANCELLED.
    let rejectPending: (() => void) | null = null;
    const slowProvider = new OpenAICompatibleProvider({
      sendChat: () =>
        new Promise((_, reject) => {
          rejectPending = () => reject(new Error('never'));
        }),
      cancelChat: cancelSpy,
    });
    const controller = new AbortController();
    const pending = slowProvider.sendChat(
      {
        requestId: 'req-abort',
        config: DEFAULT_AI_PROVIDER_CONFIG,
        messages: [{ role: 'user', content: 'Wait' }],
      },
      { signal: controller.signal },
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(cancelSpy).toHaveBeenCalledWith('req-abort');
    expect(rejectPending).toBeDefined();
  });

  it('prevents unknown provider usage cleanly via registry', () => {
    const registry = new AIProviderRegistry();
    expect(registry.get('missing-provider')).toBeUndefined();
  });
});
