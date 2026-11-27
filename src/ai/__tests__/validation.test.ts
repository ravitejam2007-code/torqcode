import { describe, expect, it } from 'vitest';
import { OPENAI_COMPATIBLE_DESCRIPTOR } from '../providers/openAiCompatibleProvider';
import {
  DEFAULT_AI_PROVIDER_CONFIG,
  parseProviderCommandError,
  sanitizeSecretText,
  validateConfigFields,
  validateReadyToSend,
} from '../validation';

describe('AI provider validation and secret sanitization', () => {
  it('validates and normalizes valid provider settings', () => {
    const result = validateConfigFields({
      providerId: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1///',
      model: ' gpt-4o-mini ',
      systemPrompt: '  Keep answers brief.  ',
      temperature: 0.4,
    });

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.config.baseUrl).toBe('https://api.openai.com/v1');
      expect(result.config.model).toBe('gpt-4o-mini');
      expect(result.config.systemPrompt).toBe('Keep answers brief.');
      expect(result.config.temperature).toBe(0.4);
    }
  });

  it('rejects malformed URLs, embedded URL credentials, missing models, and invalid temperatures', () => {
    expect(
      validateConfigFields({
        ...DEFAULT_AI_PROVIDER_CONFIG,
        baseUrl: 'ftp://example.com/v1',
      }).valid,
    ).toBe(false);

    expect(
      validateConfigFields({
        ...DEFAULT_AI_PROVIDER_CONFIG,
        baseUrl: 'https://user:secret@api.openai.com/v1',
      }).valid,
    ).toBe(false);

    expect(
      validateConfigFields({
        ...DEFAULT_AI_PROVIDER_CONFIG,
        model: '   ',
      }).valid,
    ).toBe(false);

    expect(
      validateConfigFields({
        ...DEFAULT_AI_PROVIDER_CONFIG,
        temperature: 2.5,
      }).valid,
    ).toBe(false);
  });

  it('requires a configured credential when provider mandates an API key', () => {
    const missing = validateReadyToSend(
      DEFAULT_AI_PROVIDER_CONFIG,
      {
        providerId: 'openai-compatible',
        configured: false,
        maskedHint: null,
        backend: 'Windows Credential Manager',
      },
      OPENAI_COMPATIBLE_DESCRIPTOR,
    );
    expect(missing.valid).toBe(false);

    const ready = validateReadyToSend(
      DEFAULT_AI_PROVIDER_CONFIG,
      {
        providerId: 'openai-compatible',
        configured: true,
        maskedHint: '••••abcd',
        backend: 'Windows Credential Manager',
      },
      OPENAI_COMPATIBLE_DESCRIPTOR,
    );
    expect(ready.valid).toBe(true);
  });

  it('redacts known secrets, bearer tokens, and key-prefixed strings from errors', () => {
    const leaked = sanitizeSecretText(
      'Request failed with Bearer abc.def.ghi and key sk-mysecretkey987654 and raw custom-token-42',
      ['custom-token-42'],
    );
    expect(leaked).not.toContain('abc.def.ghi');
    expect(leaked).not.toContain('sk-mysecretkey987654');
    expect(leaked).not.toContain('custom-token-42');

    const parsed = parseProviderCommandError(
      new Error(
        JSON.stringify({
          code: 'RATE_LIMITED',
          message: 'Too many requests for Bearer secret-xyz-token-1234',
          statusCode: 429,
        }),
      ),
    );
    expect(parsed.code).toBe('RATE_LIMITED');
    expect(parsed.statusCode).toBe(429);
    expect(parsed.message).not.toContain('secret-xyz-token-1234');
  });
});
