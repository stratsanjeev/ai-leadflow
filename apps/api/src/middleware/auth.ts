import { jwtMode } from '../config/env.js';
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose';
import type { Request, Response, NextFunction } from 'express';
import { AppError } from './errors.js';

export interface AuthUser {
  id: string;
  email?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

let cached: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

function signingKeys(issuer: string) {
  if (cached?.issuer !== issuer) {
    cached = {
      issuer,
      keys: createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'), {
        timeoutDuration: 4000,
        cooldownDuration: 30000,
        cacheMaxAge: 300000,
      }),
    };
  }
  return cached.keys;
}

async function verifyAccessToken(token: string, issuer: string, mode: 'ES256' | 'HS256') {
  const options = { issuer, audience: 'authenticated', requiredClaims: ['exp', 'sub'] };
  if (mode === 'HS256') {
    const secret = new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET);
    return (await jwtVerify(token, secret, { ...options, algorithms: ['HS256'] })).payload;
  }

  const { alg, kid } = decodeProtectedHeader(token);
  if (alg !== 'ES256' || typeof kid !== 'string' || !kid.trim() || kid.length > 128)
    throw new Error('Invalid signing key header');
  const { payload } = await jwtVerify(token, signingKeys(issuer), { ...options, algorithms: ['ES256'] });
  if (payload.role !== 'authenticated' || typeof payload.sub !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(payload.sub))
    throw new Error('Invalid user claims');
  return payload;
}

function getIssuer(): string {
  const url = process.env.SUPABASE_URL;
  if (!url) {
    // Fail closed: never verify tokens without enforcing the issuer.
    throw new AppError(500, 'CONFIG_ERROR', 'SUPABASE_URL is not configured; cannot verify token issuer');
  }
  return `${url}/auth/v1`;
}

/**
 * Verifies the Supabase JWT from the `Authorization: Bearer <token>` header
 * and attaches `req.user` (id + email). Rejects with 401 when missing/invalid.
 * Calls `next()` on success so the request continues to the next middleware.
 */
export async function authenticate(header: string | undefined): Promise<AuthUser> {
  if (!header) {
    throw AppError.unauthorized('Missing Authorization header');
  }

  const [scheme, token, extra] = header.split(' ');
  if (scheme !== 'Bearer' || !token || extra !== undefined) {
    throw AppError.unauthorized('Expected Authorization: Bearer <token>');
  }

  // Resolve signing config BEFORE token verification so a missing/invalid
  // configuration is a 500 (CONFIG_ERROR), not a misleading client 401.
  const mode = jwtMode();
  const issuer = getIssuer();

  let payload: JWTPayload;
  try {
    payload = await verifyAccessToken(token, issuer, mode);
  } catch {
    throw AppError.unauthorized('Invalid or expired access token');
  }

  const userId = payload.sub;
  if (typeof userId !== 'string' || !userId) {
    throw AppError.unauthorized('Token missing subject claim');
  }

  return { id: userId, email: typeof payload.email === 'string' ? payload.email : undefined };
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    req.user = await authenticate(req.headers.authorization);
    next();
  } catch (err) {
    next(err);
  }
}