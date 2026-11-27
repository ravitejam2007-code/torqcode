import {
  OpenAICompatibleProvider,
  type OpenAICompatibleTransport,
} from './providers/openAiCompatibleProvider';
import type { AIProvider, AIProviderDescriptor, AIProviderId } from './types';

export class AIProviderRegistry {
  private readonly providers = new Map<string, AIProvider>();

  register(provider: AIProvider): void {
    this.providers.set(provider.descriptor.id, provider);
  }

  get(providerId: AIProviderId): AIProvider | undefined {
    return this.providers.get(providerId);
  }

  has(providerId: AIProviderId): boolean {
    return this.providers.has(providerId);
  }

  listDescriptors(): AIProviderDescriptor[] {
    return Array.from(this.providers.values(), (p) => p.descriptor);
  }
}

export function createDefaultProviderRegistry(
  transport: OpenAICompatibleTransport,
): AIProviderRegistry {
  const registry = new AIProviderRegistry();
  registry.register(new OpenAICompatibleProvider(transport));
  return registry;
}
