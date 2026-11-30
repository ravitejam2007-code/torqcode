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

export interface OpenAICompatibleTransport {
  sendChat(request: AIChatRequest): Promise<AIChatResponse>;
  cancelChat?(requestId: string): Promise<void>;
}

export const OPENAI_DESCRIPTOR: AIProviderDescriptor = {
  id: 'openai',
  label: 'OpenAI',
  description:
    'Official OpenAI Chat Completions provider. Requires your own valid OpenAI API key and a model enabled on your account.',
  defaultBaseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-4o-mini',
  suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'o4-mini'],
  requiresApiKey: true,
  requiresBaseUrl: true,
  requiresDisplayName: false,
};

export const OPENAI_COMPATIBLE_DESCRIPTOR: AIProviderDescriptor = {
  id: 'openai-compatible',
  label: 'OpenAI-Compatible',
  description:
    'Connect to any OpenAI-compatible Chat Completions endpoint (/chat/completions). Supply your own valid API key and an accessible Model ID.',
  defaultBaseUrl: '',
  defaultModel: '',
  suggestedModels: [],
  requiresApiKey: true,
  requiresBaseUrl: true,
  requiresDisplayName: true,
};

export class OpenAICompatibleProvider implements AIProvider {
  readonly descriptor: AIProviderDescriptor;
  private readonly transport: OpenAICompatibleTransport;

  constructor(
    transport: OpenAICompatibleTransport,
    descriptor: AIProviderDescriptor = OPENAI_COMPATIBLE_DESCRIPTOR,
  ) {
    this.transport = transport;
    this.descriptor = descriptor;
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

    const fieldCheck = validateReadyToSend(
      request.config,
      {
        providerId: request.config.providerId,
        configured: true,
        maskedHint: null,
        backend: 'os',
      },
      { ...this.descriptor, requiresApiKey: false },
    );
    if (!fieldCheck.valid) {
      throw new AIProviderError('CONFIGURATION_INVALID', fieldCheck.errors[0] ?? 'Invalid config.');
    }

    if (request.messages.length === 0) {
      throw new AIProviderError('CONFIGURATION_INVALID', 'Enter a prompt message before sending.');
    }

    let abortHandler: (() => void) | null = null;
    const abortPromise = options?.signal
      ? new Promise<never>((_, reject) => {
          abortHandler = () => {
            void this.transport.cancelChat?.(request.requestId).catch(() => undefined);
            reject(new AIProviderError('CANCELLED', 'AI request cancelled.'));
          };
          options.signal?.addEventListener('abort', abortHandler, { once: true });
        })
      : null;

    try {
      const sendPromise = this.transport.sendChat({
        ...request,
        config: fieldCheck.config,
      });

      const response = abortPromise
        ? await Promise.race([sendPromise, abortPromise])
        : await sendPromise;

      if (!response || typeof response.content !== 'string' || !response.content.trim()) {
        throw new AIProviderError(
          'INVALID_RESPONSE',
          'AI provider returned an empty or invalid response payload.',
        );
      }

      return response;
    } catch (err) {
      throw parseProviderCommandError(err);
    } finally {
      if (abortHandler && options?.signal) {
        options.signal.removeEventListener('abort', abortHandler);
      }
    }
  }
}
