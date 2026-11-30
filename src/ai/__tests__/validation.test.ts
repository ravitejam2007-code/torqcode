import { describe, expect, it } from 'vitest';
import {
  COMPATIBLE_PROVIDER_PRESETS,
  findMatchingCompatiblePreset,
} from '../compatiblePresets';
import {
  OPENAI_COMPATIBLE_DESCRIPTOR,
  OPENAI_DESCRIPTOR,
} from '../providers/openAiCompatibleProvider';
import {
  DEFAULT_AI_PROVIDER_CONFIG,
  parseProviderCommandError,
  sanitizeSecretText,
  validateApiKeyInput,
  validateConfigFields,
  validateReadyToSend,
} from '../validation';

describe('AI provider validation, compatible presets, and secret sanitization', () => {
  it('validates and normalizes OpenAI, compatible preset, and custom endpoint settings', () => {
    const openaiResult = validateConfigFields({
      providerId: 'openai',
      baseUrl: 'https://api.openai.com/v1///',
      model: ' gpt-4o-mini ',
      systemPrompt: '  Keep answers brief.  ',
      temperature: 0.4,
    });
    expect(openaiResult.valid).toBe(true);
    if (openaiResult.valid) {
      expect(openaiResult.config.displayName).toBe('OpenAI');
      expect(openaiResult.config.baseUrl).toBe('https://api.openai.com/v1');
      expect(openaiResult.config.model).toBe('gpt-4o-mini');
    }

    const compatResult = validateConfigFields({
      providerId: 'openai-compatible',
      displayName: '  My Local Gateway  ',
      baseUrl: 'http://127.0.0.1:8080/v1/',
      model: ' custom-coder-7b ',
      systemPrompt: '',
      temperature: null,
    });
    expect(compatResult.valid).toBe(true);
    if (compatResult.valid) {
      expect(compatResult.config.displayName).toBe('My Local Gateway');
      expect(compatResult.config.baseUrl).toBe('http://127.0.0.1:8080/v1');
      expect(compatResult.config.model).toBe('custom-coder-7b');
    }

    for (const preset of COMPATIBLE_PROVIDER_PRESETS) {
      const presetCheck = validateConfigFields({
        providerId: 'openai-compatible',
        displayName: preset.displayName,
        baseUrl: preset.baseUrl,
        model: preset.defaultModel,
        systemPrompt: '',
        temperature: null,
      });
      expect(presetCheck.valid).toBe(true);
      expect(findMatchingCompatiblePreset(`${preset.baseUrl}/`)?.id).toBe(preset.id);
    }
    expect(findMatchingCompatiblePreset('https://custom.example.invalid/v1')).toBeNull();
  });

  it('rejects missing displayName/url/model, malformed endpoints, and secret tokens in config fields', () => {
    expect(
      validateConfigFields({
        providerId: 'openai-compatible',
        displayName: '   ',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'openai/gpt-4o-mini',
        systemPrompt: '',
        temperature: null,
      }).valid,
    ).toBe(false);

    expect(
      validateConfigFields({
        ...DEFAULT_AI_PROVIDER_CONFIG,
        baseUrl: 'ftp://example.com/v1',
      }).valid,
    ).toBe(false);

    expect(
      validateConfigFields({
        ...DEFAULT_AI_PROVIDER_CONFIG,
        baseUrl: 'https://user:pass@api.openai.com/v1',
      }).valid,
    ).toBe(false);

    expect(
      validateConfigFields({
        ...DEFAULT_AI_PROVIDER_CONFIG,
        baseUrl: 'https://api.openai.com/v1?api_key=abc',
      }).valid,
    ).toBe(false);

    expect(
      validateConfigFields({
        providerId: 'openai-compatible',
        displayName: 'sk-testfake1234567890',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'openai/gpt-4o-mini',
        systemPrompt: '',
        temperature: null,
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

    expect(validateApiKeyInput('   ')).toBeTruthy();
    expect(validateApiKeyInput('dummy\nkey')).toBeTruthy();
    expect(validateApiKeyInput('dummy-valid-api-key')).toBeNull();
  });

  it('requires a matching configured credential for the selected provider', () => {
    const missing = validateReadyToSend(
      DEFAULT_AI_PROVIDER_CONFIG,
      {
        providerId: 'openai',
        configured: false,
        maskedHint: null,
        backend: 'Windows Credential Manager',
      },
      OPENAI_DESCRIPTOR,
    );
    expect(missing.valid).toBe(false);

    const mismatchedProvider = validateReadyToSend(
      {
        providerId: 'openai-compatible',
        displayName: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        systemPrompt: '',
        temperature: null,
      },
      {
        providerId: 'openai',
        configured: true,
        maskedHint: '••••abcd',
        backend: 'Windows Credential Manager',
      },
      OPENAI_COMPATIBLE_DESCRIPTOR,
    );
    expect(mismatchedProvider.valid).toBe(false);

    const ready = validateReadyToSend(
      {
        providerId: 'openai-compatible',
        displayName: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        systemPrompt: '',
        temperature: null,
      },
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
      'Request failed with Bearer dummy.abc.def and key sk-testkey987654321 and tgp_v1_testkey12345678 and raw custom-test-token-42',
      ['custom-test-token-42'],
    );
    expect(leaked).not.toContain('dummy.abc.def');
    expect(leaked).not.toContain('sk-testkey987654321');
    expect(leaked).not.toContain('tgp_v1_testkey12345678');
    expect(leaked).not.toContain('custom-test-token-42');

    const parsedAuth = parseProviderCommandError(
      new Error(
        JSON.stringify({
          code: 'AUTH_ERROR',
          message: 'HTTP 401 failed for Bearer dummy-secret-xyz-token-1234',
          statusCode: 401,
        }),
      ),
    );
    expect(parsedAuth.code).toBe('AUTH_ERROR');
    expect(parsedAuth.statusCode).toBe(401);
    expect(parsedAuth.message).not.toContain('dummy-secret-xyz-token-1234');
  });
});
