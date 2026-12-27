import { jwtVerify, type JWTPayload } from 'jose';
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

function getJwtSecret(): Uint8Array {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) {
    // Config error — surfaces as 500, not a client 401.
    throw new AppError(500, 'CONFIG_ERROR', 'SUPABASE_JWT_SECRET is not configured');
  }
  // Supabase JWTs are HS256 signed with the project JWT secret.
  return new TextEncoder().encode(secret);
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
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header) {
      throw AppError.unauthorized('Missing Authorization header');
    }

    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw AppError.unauthorized('Expected Authorization: Bearer <token>');
    }

    // Resolve signing config BEFORE token verification so a missing/invalid
    // configuration is a 500 (CONFIG_ERROR), not a misleading client 401.
    const secret = getJwtSecret();
    const issuer = getIssuer();

    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, secret, {
        issuer,
        audience: 'authenticated',
        algorithms: ['HS256'],
      }));
    } catch {
      throw AppError.unauthorized('Invalid or expired access token');
    }

    const userId = payload.sub;
    if (!userId) {
      throw AppError.unauthorized('Token missing subject claim');
    }

    req.user = { id: userId, email: payload.email as string | undefined };
    next();
  } catch (err) {
    next(err);
  }
}