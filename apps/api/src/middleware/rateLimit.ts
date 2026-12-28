import { isIP } from 'node:net';
import type { Request, RequestHandler } from 'express';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/**
 * Lightweight in-memory fixed-window rate limiter (dependency-free, MVP).
 * Keyed by client IP (or a custom key). Per-instance only — for multi-instance
 * deployments a shared store (e.g. Redis) would be required; documented as a
 * known limitation.
 */
export function rateLimit(options: { windowMs: number; max: number; key?: (req: Request) => string }): RequestHandler {
  const { windowMs, max, key } = options;

  let nextSweep = 0;
  return (req, _res, next) => {
    // Only the Cloudflare entry trusts its platform-set client address.
    const edgeIp = req.app.locals.cloudflareIngress ? req.get('cf-connecting-ip') : undefined;
    const identifier = key ? key(req) : (edgeIp && isIP(edgeIp) ? edgeIp : req.ip ?? 'unknown');
    const now = Date.now();
    if (now >= nextSweep) {
      nextSweep = now + windowMs;
      for (const [id, entry] of buckets) if (entry.resetAt <= now) buckets.delete(id);
    }
    _res.locals.intakeAddress=identifier;
    let bucket = buckets.get(identifier);
    if(!bucket && buckets.size>=4096){
      _res.status(429).json({error:{code:'RATE_LIMITED',message:'Try again later.'}});
      return;
    }
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(identifier, bucket);
    }
    if (bucket.count >= max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      _res.set('Retry-After', String(retryAfter));
      _res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please retry shortly.' } });
      return;
    }
    bucket.count += 1;
    next();
  };
}

/**
 * Abuse protection for the public website intake endpoint: 10 submissions per
 * minute per IP. Tune via constants if needed; kept pragmatic for MVP.
 */
export const intakeRateLimit = rateLimit({ windowMs: 60_000, max: 10 });

/** Test/ops helper: clear all rate-limit buckets (e.g. between test cases). */
export function resetRateLimits(): void {
  buckets.clear();
}
