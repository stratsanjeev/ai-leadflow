import type { z } from 'zod';

export interface GenerateStructuredOptions<T> {
  systemPrompt: string;
  userPrompt: string;
  outputSchema: z.ZodType<T>;
  temperature?: number;
  maxTokens?: number;
}

/** Provider-independent AI interface. Adapters live in their own files. */
export interface AIProvider {
  readonly name: string;
  readonly model: string;
  generateStructured<T>(opts: GenerateStructuredOptions<T>): Promise<T>;
}

export class AIError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly retryable = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AIError';
  }
}

export class AITimeoutError extends AIError {
  constructor(timeoutMs: number) {
    super(`AI request timed out after ${timeoutMs}ms`, 'AI_TIMEOUT', true);
  }
}

export class AIRateLimitError extends AIError {
  constructor(message = 'AI provider rate limit exceeded') {
    super(message, 'AI_RATE_LIMIT', true);
  }
}

export class AIConfigurationError extends AIError {
  constructor(message: string) {
    super(message, 'AI_NOT_CONFIGURED', false);
  }
}

export class AIMalformedOutputError extends AIError {
  constructor(message: string) {
    super(message, 'AI_MALFORMED_OUTPUT', false);
  }
}

export class AIBusinessError extends AIError {
  constructor(message: string, retryable = false) {
    super(message, 'AI_UPSTREAM_ERROR', retryable);
  }
}
