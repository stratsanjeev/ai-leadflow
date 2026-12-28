import { getSupabaseAdmin } from '../db/supabase.js';
import { Router } from 'express';
import { PublicLeadIngestSchema } from '@ai-leadflow/shared';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/errors.js';
import { intakeRateLimit } from '../middleware/rateLimit.js';
import * as leadsService from '../services/leads.js';

export const publicRouter = Router();

/**
 * Public website lead intake. No authentication.
 *
 * - Validated with a strict schema (cannot assign users, set AI qualification,
 *   choose status, or modify existing leads).
 * - Honeypot (`website`) filled => bot: respond 202 but do NOT persist.
 * - Rate limited per IP (intakeRateLimit).
 * - Organization resolved from a public identifier (id or slug), never membership.
 * - Duplicate (org+email within 24h) => acknowledge identically without disclosing CRM data.
 * - All errors are sanitized by the central error handler (no DB/secret leakage).
 */
publicRouter.post(
  '/leads',
  intakeRateLimit,
  validate({ body: PublicLeadIngestSchema }),
  asyncHandler(async (req, res) => {
    if(req.app.locals.cloudflareIngress){
      const {data,error}=await getSupabaseAdmin().rpc('allow_intake',{p_ip:res.locals.intakeAddress}).abortSignal(AbortSignal.timeout(5000));
      if(error||data!==true){
        res.set('Retry-After','60').status(error?503:429).json({error:{code:error?'UNAVAILABLE':'RATE_LIMITED',message:'Try again later.'}});
        return;
      }
    }
    await leadsService.createPublicLead(req.body);
    res.status(202).json({ success: true });
  }),
);
