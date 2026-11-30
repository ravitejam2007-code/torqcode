import { describe, expect, it, vi } from 'vitest';
import { AIProviderRegistry, createDefaultProviderRegistry } from '../providerRegistry';
import { MockAIProvider } from '../providers/mockProvider';
import {
  OPENAI_COMPATIBLE_DESCRIPTOR,
  OpenAICompatibleProvider,
} from '../providers/openAiCompatibleProvider';
import { AIProviderError, type AIChatRequest, type AIProvider } from '../types';
import { DEFAULT_AI_PROVIDER_CONFIG } from '../validation';

describe('AI provider architecture', () => {
  it('supports OpenAI, configurable OpenAI-Compatible, and custom future providers cleanly', () => {
    const registry = createDefaultProviderRegistry({
      sendChat: vi.fn(),
    });
    expect(registry.has('openai')).toBe(true);
    expect(registry.has('openai-compatible')).toBe(true);
    expect(registry.listDescriptors().map((d) => d.id)).toEqual(['openai', 'openai-compatible']);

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
      'openai',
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

  it('handles OpenAI and custom OpenAI-compatible requests, auth redaction, invalid payloads, and cancellation', async () => {
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const sendSpy = vi.fn(async (req: AIChatRequest) => ({
      content: `Echo(${req.config.displayName}:${req.config.baseUrl}:${req.config.model}:${req.messages.length})`,
      model: req.config.model,
      finishReason: 'stop',
      usage: { promptTokens: 4, completionTokens: 2, totalTokens: 6 },
    }));

    const provider = new OpenAICompatibleProvider(
      {
        sendChat: sendSpy,
        cancelChat: cancelSpy,
      },
      OPENAI_COMPATIBLE_DESCRIPTOR,
    );

    const customOk = await provider.sendChat({
      requestId: 'req-custom',
      config: {
        providerId: 'openai-compatible',
        displayName: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1/',
        model: 'openai/gpt-4o-mini',
        systemPrompt: '',
        temperature: null,
      },
      messages: [{ role: 'user', content: 'Hello Compatible AI' }],
    });
    expect(customOk.content).toBe(
      'Echo(OpenRouter:https://openrouter.ai/api/v1:openai/gpt-4o-mini:1)',
    );
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Rejects compatible provider requests missing displayName before transport call.
    await expect(
      provider.sendChat({
        requestId: 'req-missing-name',
        config: {
          providerId: 'openai-compatible',
          displayName: '   ',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openai/gpt-4o-mini',
          systemPrompt: '',
          temperature: null,
        },
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'CONFIGURATION_INVALID' });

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
        config: {
          ...DEFAULT_AI_PROVIDER_CONFIG,
          providerId: 'openai-compatible',
          displayName: 'Custom Gateway',
        },
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });

    // Error message redacts sensitive tokens on 401/403 authentication errors.
    const errProvider = new OpenAICompatibleProvider({
      sendChat: async () => {
        throw new Error(
          JSON.stringify({
            code: 'AUTH_ERROR',
            message: 'Auth failed for Bearer sk-testfake1234567890abcdef',
            statusCode: 401,
          }),
        );
      },
    });
    await expect(
      errProvider.sendChat({
        requestId: 'req-auth-err',
        config: {
          ...DEFAULT_AI_PROVIDER_CONFIG,
          providerId: 'openai-compatible',
          displayName: 'Custom Gateway',
        },
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AIProviderError &&
        err.code === 'AUTH_ERROR' &&
        err.statusCode === 401 &&
        !err.message.includes('sk-testfake1234567890abcdef')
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
        config: {
          ...DEFAULT_AI_PROVIDER_CONFIG,
          providerId: 'openai-compatible',
          displayName: 'Custom Gateway',
        },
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
