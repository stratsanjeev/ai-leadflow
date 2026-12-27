import { AIConfigurationError, type AIProvider } from './provider.js';
import { OpenAICompatProvider } from './openaiCompatProvider.js';

/**
 * Provider factory. Supports a single real adapter (OpenAI-compatible) today,
 * selected via AI_PROVIDER. Extensible: add an adapter + branch here.
 *
 * Fails gracefully (AIConfigurationError) when credentials are missing rather
 * than fabricating results. Never logs the API key.
 */
export function getAiProvider(): AIProvider {
  const provider = (process.env.AI_PROVIDER ?? 'openai-compat').trim().toLowerCase();
  if (provider !== 'openai-compat' && provider !== 'openai') {
    throw new AIConfigurationError(
      `Unsupported AI_PROVIDER "${provider}". Supported: "openai-compat".`,
    );
  }
  const apiKey = process.env.AI_API_KEY;
  if (!apiKey) {
    throw new AIConfigurationError(
      'AI is not configured: set AI_API_KEY (and optionally AI_MODEL, AI_BASE_URL). ' +
        'In tests, inject a provider instead.',
    );
  }
  return new OpenAICompatProvider({
    apiKey,
    model: process.env.AI_MODEL ?? 'gpt-4o-mini',
    baseUrl: process.env.AI_BASE_URL ?? 'https://api.openai.com/v1',
    timeoutMs: Number.parseInt(process.env.AI_TIMEOUT_MS ?? '30000', 10),
    maxRetries: Number.parseInt(process.env.AI_MAX_RETRIES ?? '2', 10),
  });
}

// Re-export error types so services/tests can import them from the facade.
export {
  AIError,
  AITimeoutError,
  AIRateLimitError,
  AIConfigurationError,
  AIMalformedOutputError,
  AIBusinessError,
} from './provider.js';
export type { AIProvider, GenerateStructuredOptions } from './provider.js';
