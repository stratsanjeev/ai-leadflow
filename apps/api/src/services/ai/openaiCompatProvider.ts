import { z } from 'zod';
import {
  AIError,
  AIBusinessError,
  AIMalformedOutputError,
  AITimeoutError,
  AIRateLimitError,
  type AIProvider,
  type GenerateStructuredOptions,
} from './provider.js';

interface OpenAICompatConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  name?: string;
}

/**
 * OpenAI-compatible chat-completions adapter (works with OpenAI and any
 * OpenAI-compatible endpoint). Keeps provider-specific HTTP concerns here so
 * the rest of the app talks only to the AIProvider interface.
 */
export class OpenAICompatProvider implements AIProvider {
  readonly name: string;
  readonly model: string;
  private readonly cfg: Required<OpenAICompatConfig>;

  constructor(cfg: OpenAICompatConfig) {
    this.cfg = { name: 'openai-compat', ...cfg };
    this.name = this.cfg.name ?? 'openai-compat';
    this.model = cfg.model;
  }

  async generateStructured<T>(opts: GenerateStructuredOptions<T>): Promise<T> {
    const { systemPrompt, userPrompt, outputSchema, temperature = 0.2, maxTokens } = opts;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.cfg.maxRetries; attempt += 1) {
      try {
        return await this.callOnce<T>({ systemPrompt, userPrompt, outputSchema, temperature, maxTokens });
      } catch (e) {
        lastErr = e;
        const retryable = e instanceof AIError ? e.retryable : false;
        if (!retryable || attempt === this.cfg.maxRetries) break;
        await sleep(backoff(attempt));
      }
    }
    if (lastErr instanceof AIError) throw lastErr;
    throw new AIBusinessError('AI request failed');
  }

  private async callOnce<T>(args: {
    systemPrompt: string;
    userPrompt: string;
    outputSchema: z.ZodType<T>;
    temperature: number;
    maxTokens?: number;
  }): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
    try {
      const res = await fetch(`${this.cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: this.cfg.model,
          temperature: args.temperature,
          max_tokens: Math.max(1, Math.min(args.maxTokens ?? 1024, 2048)),
          messages: [
            { role: 'system', content: args.systemPrompt },
            { role: 'user', content: args.userPrompt },
          ],
        }),
        signal: controller.signal,
      });

      if (res.status === 429) throw new AIRateLimitError();
      if (res.status >= 500) throw new AIBusinessError(`AI upstream responded ${res.status}`, true);
      if (!res.ok) throw new AIBusinessError(`AI upstream responded ${res.status}`);

      const reader = res.body?.getReader();
      if (!reader) throw new AIMalformedOutputError('Missing provider response');
      let size = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 131072) {
          void reader.cancel().catch(() => {});
          throw new AIMalformedOutputError('Provider response too large');
        }
        chunks.push(value);
      }
      const decoder = new TextDecoder();
      const text = chunks.map(chunk => decoder.decode(chunk,{stream:true})).join('') + decoder.decode();
      let content: unknown;
      try { content = JSON.parse(text)?.choices?.[0]?.message?.content; }
      catch { throw new AIMalformedOutputError('Malformed provider response'); }
      if (typeof content !== 'string') {
        throw new AIMalformedOutputError('AI response did not contain message content');
      }
      const json = extractJsonObject(content);
      const parsed = args.outputSchema.safeParse(json);
      if (!parsed.success) {
        throw new AIMalformedOutputError('AI response failed structured validation');
      }
      return parsed.data;
    } catch (e) {
      if (e instanceof AIError) throw e;
      if (e instanceof Error && e.name === 'AbortError') throw new AITimeoutError(this.cfg.timeoutMs);
      throw new AIBusinessError('AI transport failed', true);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Pull the first JSON object out of model output (tolerates prose/code fences). */
function extractJsonObject(content: string): unknown {
  const trimmed = content.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      /* fall through */
    }
  }
  throw new AIMalformedOutputError('AI response did not contain valid JSON');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt: number) => Math.min(2000, 250 * 2 ** attempt) + Math.random() * 250;
