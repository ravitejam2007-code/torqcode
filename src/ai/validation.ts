import {
  AIProviderError,
  type AICredentialStatus,
  type AIProviderConfig,
  type AIProviderDescriptor,
  type AIProviderErrorCode,
  type AIValidationResult,
} from './types';

export const OPENAI_PROVIDER_ID = 'openai';
export const OPENAI_COMPATIBLE_PROVIDER_ID = 'openai-compatible';

export const DEFAULT_AI_PROVIDER_CONFIG: AIProviderConfig = {
  providerId: OPENAI_PROVIDER_ID,
  displayName: 'OpenAI',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  systemPrompt: '',
  temperature: null,
};

export const DEFAULT_CREDENTIAL_STATUS: AICredentialStatus = {
  providerId: OPENAI_PROVIDER_ID,
  configured: false,
  maskedHint: null,
  backend: 'OS Credential Store',
};

const KNOWN_ERROR_CODES: ReadonlySet<AIProviderErrorCode> = new Set([
  'CONFIGURATION_INVALID',
  'AUTH_ERROR',
  'RATE_LIMITED',
  'NETWORK_ERROR',
  'INVALID_RESPONSE',
  'PROVIDER_ERROR',
  'CANCELLED',
  'UNKNOWN',
]);

export function sanitizeSecretText(input: string, knownSecrets: string[] = []): string {
  let out = input;
  for (const secret of knownSecrets) {
    const trimmed = secret.trim();
    if (trimmed) {
      out = out.split(trimmed).join('[REDACTED]');
    }
  }
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, '$1[REDACTED]');
  out = out.replace(/\b(sk-|gsk_|xai-|hf_|AIza|tgp_v1_)[A-Za-z0-9._\-+/=]{8,}/gi, '[REDACTED]');
  return out;
}

export function containsSecretToken(input: string): boolean {
  return (
    /Bearer\s+[A-Za-z0-9._\-+/=]{6,}/i.test(input) ||
    /\b(sk-|gsk_|xai-|hf_|AIza|tgp_v1_)[A-Za-z0-9._\-+/=]{8,}/i.test(input)
  );
}

export function validateApiKeyInput(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    return 'API key is required.';
  }
  if (/[\r\n\0\x00-\x1f\x7f]/.test(trimmed)) {
    return 'API key cannot contain newline or control characters.';
  }
  return null;
}

export function parseProviderCommandError(err: unknown): AIProviderError {
  if (err instanceof AIProviderError) {
    return new AIProviderError(err.code, sanitizeSecretText(err.message), err.statusCode);
  }

  const rawText = err instanceof Error ? err.message : String(err ?? 'Unknown AI error');
  try {
    const parsed = JSON.parse(rawText) as {
      code?: string;
      message?: string;
      statusCode?: number | null;
    };
    if (parsed && typeof parsed.message === 'string') {
      const code = KNOWN_ERROR_CODES.has(parsed.code as AIProviderErrorCode)
        ? (parsed.code as AIProviderErrorCode)
        : 'UNKNOWN';
      return new AIProviderError(
        code,
        sanitizeSecretText(parsed.message),
        typeof parsed.statusCode === 'number' ? parsed.statusCode : undefined,
      );
    }
  } catch {
    // Fallback to plain error string below.
  }

  return new AIProviderError('UNKNOWN', sanitizeSecretText(rawText));
}

export function validateConfigFields(
  raw: AIProviderConfig,
  options: { requiresBaseUrl?: boolean; requiresDisplayName?: boolean } = {},
): AIValidationResult {
  const providerId = raw.providerId.trim();
  const requiresBaseUrl = options.requiresBaseUrl ?? true;
  const requiresDisplayName =
    options.requiresDisplayName ?? providerId === OPENAI_COMPATIBLE_PROVIDER_ID;
  const errors: string[] = [];

  if (!providerId || !/^[A-Za-z0-9_-]{1,64}$/.test(providerId)) {
    errors.push('Provider ID is invalid.');
  }

  const rawDisplayName = (raw.displayName ?? '').trim();
  let displayName = rawDisplayName;
  if (!displayName) {
    if (requiresDisplayName) {
      errors.push('Provider display name is required.');
    } else if (providerId === OPENAI_PROVIDER_ID) {
      displayName = 'OpenAI';
    } else if (providerId === 'mock') {
      displayName = 'Mock AI Provider';
    } else {
      displayName = providerId;
    }
  } else {
    if (displayName.length > 64) {
      errors.push('Provider display name must be 64 characters or fewer.');
    }
    if (/[\r\n\t\0\x00-\x1f\x7f]/.test(displayName)) {
      errors.push('Provider display name contains invalid control characters.');
    }
    if (containsSecretToken(displayName)) {
      errors.push('Provider display name cannot contain an API key or bearer token.');
    }
  }

  let normalizedUrl = raw.baseUrl.trim();
  if (requiresBaseUrl || normalizedUrl.length > 0) {
    if (!normalizedUrl) {
      errors.push('API Base URL is required.');
    } else if (/\s/.test(normalizedUrl) || /[\x00-\x1f\x7f]/.test(normalizedUrl)) {
      errors.push('API Base URL cannot contain spaces or control characters.');
    } else if (containsSecretToken(normalizedUrl)) {
      errors.push('API Base URL must not contain an API key or bearer token.');
    } else {
      try {
        const parsed = new URL(normalizedUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          errors.push('API Base URL must start with https:// or http://.');
        } else if (!parsed.hostname) {
          errors.push('API Base URL must include a hostname.');
        } else if (parsed.username || parsed.password) {
          errors.push('API Base URL must not embed credentials.');
        } else if (parsed.search || parsed.hash || normalizedUrl.includes('?') || normalizedUrl.includes('#')) {
          errors.push('API Base URL must not contain query parameters or URL fragments.');
        } else {
          normalizedUrl = parsed.toString().replace(/\/+$/, '');
        }
      } catch {
        errors.push('API Base URL must be a valid URL (e.g. https://api.openai.com/v1).');
      }
    }
  }

  const model = raw.model.trim();
  if (!model) {
    errors.push('Model ID is required.');
  } else if (model.length > 160) {
    errors.push('Model ID must be 160 characters or fewer.');
  } else if (/[\r\n\t\0\x00-\x1f\x7f]/.test(model)) {
    errors.push('Model ID contains invalid control characters.');
  } else if (containsSecretToken(model)) {
    errors.push('Model ID cannot contain an API key or bearer token.');
  }

  let temperature = raw.temperature;
  if (temperature !== null && temperature !== undefined) {
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      errors.push('Temperature must be between 0.0 and 2.0.');
    }
  } else {
    temperature = null;
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    config: {
      providerId,
      displayName,
      baseUrl: normalizedUrl,
      model,
      systemPrompt: raw.systemPrompt.trim(),
      temperature,
    },
  };
}

export function validateReadyToSend(
  rawConfig: AIProviderConfig,
  credential: AICredentialStatus | null,
  descriptor: Pick<
    AIProviderDescriptor,
    'id' | 'label' | 'requiresApiKey' | 'requiresBaseUrl' | 'requiresDisplayName'
  >,
): AIValidationResult {
  const fieldsResult = validateConfigFields(rawConfig, {
    requiresBaseUrl: descriptor.requiresBaseUrl,
    requiresDisplayName: descriptor.requiresDisplayName,
  });
  const errors = fieldsResult.valid ? [] : [...fieldsResult.errors];

  if (descriptor.requiresApiKey) {
    const matchesProvider = !credential || credential.providerId === rawConfig.providerId.trim();
    if (!credential || !credential.configured || !matchesProvider) {
      const displayLabel = rawConfig.displayName?.trim() || descriptor.label;
      errors.push(
        `API key is not configured for ${displayLabel}. Open Settings -> AI Provider to add a valid API key.`,
      );
    }
  }

  if (errors.length > 0 || !fieldsResult.valid) {
    return { valid: false, errors };
  }

  return fieldsResult;
}
