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
  const apiKey = process.env.AI_API_KEY?.trim();
  const model = process.env.AI_MODEL?.trim();
  const baseUrl = process.env.AI_BASE_URL?.trim();
  if (process.env.AI_ENABLED !== 'true' || !apiKey || !model || !baseUrl)
    throw new AIConfigurationError('AI is disabled or missing provider configuration.');
  let endpoint: URL;
  try { endpoint = new URL(baseUrl); } catch { throw new AIConfigurationError('Invalid AI endpoint'); }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
    throw new AIConfigurationError('Invalid AI endpoint');
  const timeoutMs = Number(process.env.AI_TIMEOUT_MS ?? 15000);
  const maxRetries = Number(process.env.AI_MAX_RETRIES ?? 0);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000 ||
      !Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 2)
    throw new AIConfigurationError('Invalid AI timeout or retry limit');
  return new OpenAICompatProvider({apiKey,model,baseUrl,timeoutMs,maxRetries});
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
