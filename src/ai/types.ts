export type AIRole = 'system' | 'user' | 'assistant';

export type AIProviderId = 'openai' | 'openai-compatible' | 'mock' | (string & {});

export interface AIUsage {
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
}

export interface AIChatMessage {
  id: string;
  role: AIRole;
  content: string;
  createdAt: number;
  requestId?: string;
  model?: string;
  usage?: AIUsage | null;
}

export interface AIProviderConfig {
  providerId: AIProviderId;
  displayName?: string;
  baseUrl: string;
  model: string;
  systemPrompt: string;
  temperature: number | null;
}

export interface AICredentialStatus {
  providerId: string;
  configured: boolean;
  maskedHint: string | null;
  backend: string;
}

export interface AIConfigBundle {
  config: AIProviderConfig;
  credential: AICredentialStatus;
}

export interface AIProviderDescriptor {
  id: AIProviderId;
  label: string;
  description: string;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  requiresApiKey: boolean;
  requiresBaseUrl: boolean;
  requiresDisplayName?: boolean;
}

export type AIValidationResult =
  | { valid: true; config: AIProviderConfig }
  | { valid: false; errors: string[] };

export interface AIChatMessageInput {
  role: AIRole;
  content: string;
}

export interface AIChatRequest {
  requestId: string;
  config: AIProviderConfig;
  messages: AIChatMessageInput[];
}

export interface AIChatResponse {
  content: string;
  model: string;
  finishReason: string | null;
  usage: AIUsage | null;
}

export type AIProviderErrorCode =
  | 'CONFIGURATION_INVALID'
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'INVALID_RESPONSE'
  | 'PROVIDER_ERROR'
  | 'CANCELLED'
  | 'UNKNOWN';

export class AIProviderError extends Error {
  readonly code: AIProviderErrorCode;
  readonly statusCode?: number;

  constructor(code: AIProviderErrorCode, message: string, statusCode?: number) {
    super(message);
    this.name = 'AIProviderError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface AIProvider {
  readonly descriptor: AIProviderDescriptor;
  validateConfig(
    config: AIProviderConfig,
    credential: AICredentialStatus | null,
  ): AIValidationResult;
  sendChat(
    request: AIChatRequest,
    options?: { signal?: AbortSignal },
  ): Promise<AIChatResponse>;
}
