import {
  AIProviderError,
  type AICredentialStatus,
  type AIProviderConfig,
  type AIProviderDescriptor,
  type AIProviderErrorCode,
  type AIValidationResult,
} from './types';

export const DEFAULT_AI_PROVIDER_CONFIG: AIProviderConfig = {
  providerId: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  systemPrompt: '',
  temperature: null,
};

export const DEFAULT_CREDENTIAL_STATUS: AICredentialStatus = {
  providerId: 'openai-compatible',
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
  out = out.replace(/\b(sk-|gsk_|xai-|hf_|AIza)[A-Za-z0-9._\-+/=]{8,}/g, '[REDACTED]');
  return out;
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
  options: { requiresBaseUrl?: boolean } = {},
): AIValidationResult {
  const requiresBaseUrl = options.requiresBaseUrl ?? true;
  const errors: string[] = [];

  const providerId = raw.providerId.trim();
  if (!providerId || !/^[A-Za-z0-9_-]{1,64}$/.test(providerId)) {
    errors.push('Provider ID is invalid.');
  }

  let normalizedUrl = raw.baseUrl.trim();
  if (requiresBaseUrl || normalizedUrl.length > 0) {
    if (!normalizedUrl) {
      errors.push('Provider Base URL is required.');
    } else {
      try {
        const parsed = new URL(normalizedUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          errors.push('Provider Base URL must start with https:// or http://.');
        } else if (!parsed.hostname) {
          errors.push('Provider Base URL must include a hostname.');
        } else if (parsed.username || parsed.password) {
          errors.push('Provider Base URL must not embed credentials.');
        } else {
          normalizedUrl = parsed.toString().replace(/\/+$/, '');
        }
      } catch {
        errors.push('Provider Base URL must be a valid URL (e.g. https://api.openai.com/v1).');
      }
    }
  }

  const model = raw.model.trim();
  if (!model) {
    errors.push('Model ID is required.');
  } else if (/[\r\n\t\0]/.test(model)) {
    errors.push('Model ID contains invalid control characters.');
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
  descriptor: Pick<AIProviderDescriptor, 'id' | 'label' | 'requiresApiKey' | 'requiresBaseUrl'>,
): AIValidationResult {
  const fieldsResult = validateConfigFields(rawConfig, {
    requiresBaseUrl: descriptor.requiresBaseUrl,
  });
  const errors = fieldsResult.valid ? [] : [...fieldsResult.errors];

  if (descriptor.requiresApiKey) {
    const matchesProvider = !credential || credential.providerId === rawConfig.providerId.trim();
    if (!credential || !credential.configured || !matchesProvider) {
      errors.push(
        `API key is not configured for ${descriptor.label}. Add your key in Settings -> AI Provider.`,
      );
    }
  }

  if (errors.length > 0 || !fieldsResult.valid) {
    return { valid: false, errors };
  }

  return fieldsResult;
}
