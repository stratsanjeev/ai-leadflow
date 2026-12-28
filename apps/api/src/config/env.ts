/**
 * Startup environment validation.
 *
 * Fails fast on missing required configuration and (in production) rejects
 * insecure placeholder/test secrets so a misconfigured deploy cannot silently
 * run with development credentials. Must be called before the app starts
 * serving traffic (see src/index.ts).
 */
import { AppError } from '../middleware/errors.js';

export interface AppEnv {
  port: number;
  nodeEnv: string;
  corsOrigin: string[];
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
}

// Pin the algorithm in server configuration, never derive it from a token.
export function jwtMode(nodeEnv = process.env.NODE_ENV): 'ES256' | 'HS256' {
  const secret = process.env.SUPABASE_JWT_SECRET;
  const mode = process.env.SUPABASE_JWT_ALG || (nodeEnv === 'test' && secret ? 'HS256' : 'ES256');
  if (mode === 'HS256' && (nodeEnv === 'test' || nodeEnv === 'development') &&
      secret && secret.length >= 32) return mode;
  if (mode !== 'ES256' || secret) throw new Error('Invalid Supabase JWT configuration');
  const url = new URL(process.env.SUPABASE_URL || '');
  if (url.protocol !== 'https:' || url.origin !== process.env.SUPABASE_URL)
    throw new Error('ES256 requires a trusted HTTPS Supabase origin');
  return mode;
}

// Insecure values that must never be accepted in production.
const INSECURE_SECRET_PATTERNS = [
  /^(your-|your_)/i, // .env.example placeholders
  /^test-/i,
  /^changeme/i,
  /^secret$/i,
  /^development$/i,
];

function isInsecureSecret(value: string | undefined): boolean {
  if (!value) return false;
  if (INSECURE_SECRET_PATTERNS.some((re) => re.test(value))) return true;
  if (value.length < 32) return true;
  return false;
}

/**
 * Validates process.env and returns the resolved app configuration.
 * Throws an AppError (500 CONFIG_ERROR) on any problem so the process exits
 * rather than serving traffic with incomplete/insecure configuration.
 */
export function validateEnv(nodeEnv: string = process.env.NODE_ENV ?? 'development'): AppEnv {
  const errors: string[] = [];

  const port = Number(process.env.PORT ?? 4000);
  if (!Number.isInteger(port) || port <= 0) errors.push('PORT must be a positive integer');

  const supabaseUrl = process.env.SUPABASE_URL;
  if (!supabaseUrl) errors.push('SUPABASE_URL is required');
  else if (nodeEnv === 'production' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(supabaseUrl))
    errors.push('SUPABASE_URL must be a HTTPS remote host in production (got a local/loopback URL)');

  try { jwtMode(nodeEnv); } catch { errors.push('Invalid Supabase JWT configuration'); }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) errors.push('SUPABASE_SERVICE_ROLE_KEY is required');
  else if (nodeEnv === 'production' && isInsecureSecret(serviceRoleKey))
    errors.push('SUPABASE_SERVICE_ROLE_KEY looks like a placeholder/test key and is not allowed in production');

  if (errors.length > 0) {
    throw new AppError(500, 'CONFIG_ERROR', `Invalid environment configuration: ${errors.join('; ')}`);
  }

  const corsOrigin = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
    : ['http://localhost:5173'];


  return {
    port,
    nodeEnv,
    corsOrigin,
    supabaseUrl: supabaseUrl as string,
    supabaseServiceRoleKey: serviceRoleKey as string,
  };
}
