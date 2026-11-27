import { parseProviderCommandError, validateReadyToSend } from '../validation';
import {
  AIProviderError,
  type AIChatRequest,
  type AIChatResponse,
  type AICredentialStatus,
  type AIProvider,
  type AIProviderConfig,
  type AIProviderDescriptor,
  type AIValidationResult,
} from '../types';

export type MockChatResponder = (
  request: AIChatRequest,
) => Promise<AIChatResponse> | AIChatResponse;

export const MOCK_PROVIDER_DESCRIPTOR: AIProviderDescriptor = {
  id: 'mock',
  label: 'Mock AI Provider',
  description: 'Deterministic offline provider for automated testing.',
  defaultBaseUrl: '',
  defaultModel: 'mock-model',
  suggestedModels: ['mock-model'],
  requiresApiKey: false,
  requiresBaseUrl: false,
};

export interface MockAIProviderOptions {
  requiresApiKey?: boolean;
  delayMs?: number;
  responder?: MockChatResponder;
}

export class MockAIProvider implements AIProvider {
  readonly descriptor: AIProviderDescriptor;
  readonly recordedRequests: AIChatRequest[] = [];
  private readonly delayMs: number;
  private responder: MockChatResponder;

  constructor(options: MockAIProviderOptions = {}) {
    this.descriptor = {
      ...MOCK_PROVIDER_DESCRIPTOR,
      requiresApiKey: options.requiresApiKey ?? false,
    };
    this.delayMs = options.delayMs ?? 0;
    this.responder =
      options.responder ??
      ((req) => {
        const lastUser = [...req.messages].reverse().find((m) => m.role === 'user');
        return {
          content: `Mock reply to: ${lastUser?.content ?? ''}`,
          model: req.config.model || 'mock-model',
          finishReason: 'stop',
          usage: { promptTokens: 10, completionTokens: 8, totalTokens: 18 },
        };
      });
  }

  setResponder(next: MockChatResponder): void {
    this.responder = next;
  }

  validateConfig(
    config: AIProviderConfig,
    credential: AICredentialStatus | null,
  ): AIValidationResult {
    return validateReadyToSend(config, credential, this.descriptor);
  }

  async sendChat(
    request: AIChatRequest,
    options?: { signal?: AbortSignal },
  ): Promise<AIChatResponse> {
    if (options?.signal?.aborted) {
      throw new AIProviderError('CANCELLED', 'AI request cancelled.');
    }

    const validation = validateReadyToSend(
      request.config,
      {
        providerId: request.config.providerId,
        configured: true,
        maskedHint: null,
        backend: 'mock',
      },
      { ...this.descriptor, requiresApiKey: false },
    );
    if (!validation.valid) {
      throw new AIProviderError('CONFIGURATION_INVALID', validation.errors[0] ?? 'Invalid config.');
    }

    if (request.messages.length === 0) {
      throw new AIProviderError('CONFIGURATION_INVALID', 'Enter a prompt message before sending.');
    }

    this.recordedRequests.push({
      ...request,
      messages: request.messages.map((m) => ({ ...m })),
    });

    if (this.delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          options?.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, this.delayMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new AIProviderError('CANCELLED', 'AI request cancelled.'));
        };
        options?.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }

    if (options?.signal?.aborted) {
      throw new AIProviderError('CANCELLED', 'AI request cancelled.');
    }

    try {
      const response = await this.responder(request);
      if (!response || typeof response.content !== 'string' || !response.content.trim()) {
        throw new AIProviderError(
          'INVALID_RESPONSE',
          'Mock provider returned an empty response payload.',
        );
      }
      return response;
    } catch (err) {
      throw parseProviderCommandError(err);
    }
  }
}
