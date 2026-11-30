export interface CompatibleProviderPreset {
  id: string;
  displayName: string;
  baseUrl: string;
  suggestedModels: string[];
  defaultModel: string;
  docsNote: string;
}

/**
 * Optional presets for common OpenAI-compatible Chat Completions (/chat/completions)
 * providers whose official compatibility base URLs have been verified against vendor docs.
 * Users must supply their own valid API key and a Model ID enabled on their account.
 */
export const COMPATIBLE_PROVIDER_PRESETS: readonly CompatibleProviderPreset[] = [
  {
    id: 'openrouter',
    displayName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    suggestedModels: [
      'openai/gpt-4o-mini',
      'anthropic/claude-3.5-sonnet',
      'meta-llama/llama-3.3-70b-instruct',
    ],
    defaultModel: 'openai/gpt-4o-mini',
    docsNote: 'Routes requests via https://openrouter.ai/api/v1/chat/completions using an OpenRouter API key.',
  },
  {
    id: 'groq',
    displayName: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    suggestedModels: ['llama-3.3-70b-versatile'],
    defaultModel: 'llama-3.3-70b-versatile',
    docsNote: 'Official Groq OpenAI-compatible endpoint (/openai/v1/chat/completions).',
  },
  {
    id: 'deepseek',
    displayName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    defaultModel: 'deepseek-chat',
    docsNote: 'Official DeepSeek Chat Completions endpoint (/chat/completions; /v1 is also accepted).',
  },
  {
    id: 'together',
    displayName: 'Together AI',
    baseUrl: 'https://api.together.ai/v1',
    suggestedModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo'],
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    docsNote: 'Official Together AI OpenAI-compatible endpoint (/v1/chat/completions).',
  },
  {
    id: 'google-gemini',
    displayName: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    defaultModel: 'gemini-2.5-flash',
    docsNote: 'Google Gemini OpenAI compatibility layer (/v1beta/openai/chat/completions) using a Gemini API key.',
  },
  {
    id: 'mistral',
    displayName: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/openai/v1',
    suggestedModels: ['mistral-small-latest'],
    defaultModel: 'mistral-small-latest',
    docsNote: 'Official Mistral OpenAI-compatible endpoint (/openai/v1/chat/completions).',
  },
];

export function normalizeEndpointForMatch(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

export function findMatchingCompatiblePreset(baseUrl: string): CompatibleProviderPreset | null {
  const normalized = normalizeEndpointForMatch(baseUrl);
  if (!normalized) {
    return null;
  }
  return (
    COMPATIBLE_PROVIDER_PRESETS.find(
      (preset) => normalizeEndpointForMatch(preset.baseUrl) === normalized,
    ) ?? null
  );
}
